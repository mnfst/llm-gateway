import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { TtlCache } from '../common/utils/ttl-cache';
import { GuardrailConnection } from '../entities/guardrail-connection.entity';
import { RoutingCacheService } from '../routing/routing-core/routing-cache.service';
import { GuardrailCheckError, isTransientReason } from './guardrail-check.types';
import {
  connectionAccess,
  loadConnection,
  type ConnectionAccess,
  type KnownConnection,
} from './guardrail-connection-access';

const CONNECTION_TTL_MS = 60_000;
const MAX_CONNECTIONS = 5_000;
/** Failed checks in a row after which a connection is left alone. */
export const BREAKER_FAILURES = 3;
export const BREAKER_OPEN_MS = 30_000;
const MAX_BREAKERS = 5_000;
/** How long a clean verdict is remembered. */
const VERDICT_TTL_MS = 10 * 60_000;
const MAX_VERDICTS = 50_000;

interface Breaker {
  failures: number;
  openUntil: number;
}

/**
 * What the request path needs from a connection without asking the database
 * and the DNS at every step: the row, its decrypted key and its checked
 * address, kept for a minute and dropped on every write to the tenant's
 * connections (`RoutingCacheService.invalidateTenant`, which reaches every
 * instance). It also remembers which connections keep failing, and which
 * texts a connection already found clean.
 */
@Injectable()
export class GuardrailConnectionStore {
  private readonly rows = new TtlCache<string, KnownConnection>({
    maxSize: MAX_CONNECTIONS,
    ttlMs: CONNECTION_TTL_MS,
  });
  private readonly access = new TtlCache<string, ConnectionAccess>({
    maxSize: MAX_CONNECTIONS,
    ttlMs: CONNECTION_TTL_MS,
  });
  private readonly clean = new TtlCache<string, true>({
    maxSize: MAX_VERDICTS,
    ttlMs: VERDICT_TTL_MS,
  });
  private readonly breakers = new TtlCache<string, Breaker>({
    maxSize: MAX_BREAKERS,
    ttlMs: 10 * BREAKER_OPEN_MS,
  });
  /** Bumped on a write: entries stored under an older number are never read again. */
  private readonly versions = new Map<string, number>();

  constructor(
    @InjectRepository(GuardrailConnection)
    private readonly connections: Repository<GuardrailConnection>,
    routingCache: RoutingCacheService,
  ) {
    routingCache.addTenantInvalidationListener((tenantId) => this.forget(tenantId));
  }

  /** Drops what is kept of a tenant's connections. */
  forget(tenantId: string): void {
    if (this.versions.size >= MAX_CONNECTIONS) {
      // The numbers start again from 0: what was kept under an old 0 must go with them.
      this.versions.clear();
      this.rows.clear();
      this.access.clear();
    }
    this.versions.set(tenantId, (this.versions.get(tenantId) ?? 0) + 1);
  }

  private key(tenantId: string, connectionId: string): string {
    return `${tenantId}:${this.versions.get(tenantId) ?? 0}:${connectionId}`;
  }

  /** One connection of the tenant. Throws `not_found` for another tenant's, or a service that left. */
  async load(tenantId: string, connectionId: string): Promise<KnownConnection> {
    const key = this.key(tenantId, connectionId);
    const kept = this.rows.get(key);
    if (kept) return kept;
    const row = await loadConnection(this.connections, tenantId, connectionId);
    // A write that landed while the row was read must not be hidden by it.
    if (key === this.key(tenantId, connectionId)) this.rows.set(key, row);
    return row;
  }

  /** The settings and the key of a connection. Throws `invalid_settings` when they cannot be used. */
  async accessOf(row: KnownConnection): Promise<ConnectionAccess> {
    const key = `${this.key(row.tenant_id, row.id)}:${this.stamp(row)}`;
    const kept = this.access.get(key);
    if (kept) return kept;
    const access = await connectionAccess(row);
    this.access.set(key, access);
    return access;
  }

  /** Changes whenever the connection is saved. */
  stamp(row: KnownConnection): string {
    return String(new Date(row.updated_at).getTime());
  }

  /** Throws `circuit_open` while a connection that kept failing is left alone. */
  assertAvailable(connectionId: string): void {
    const breaker = this.breakers.get(connectionId);
    if (breaker && breaker.openUntil > Date.now()) throw new GuardrailCheckError('circuit_open');
  }

  /** A check that got its answer: the connection works. */
  succeeded(connectionId: string): void {
    this.breakers.delete(connectionId);
  }

  /**
   * A check that failed. Only a service that is away, slow or busy counts: a
   * refused text or a wrong key says nothing about the next call.
   */
  failed(connectionId: string, error: unknown): void {
    if (!(error instanceof GuardrailCheckError) || !isTransientReason(error.reason)) return;
    const failures = (this.breakers.get(connectionId)?.failures ?? 0) + 1;
    const openUntil = failures >= BREAKER_FAILURES ? Date.now() + BREAKER_OPEN_MS : 0;
    this.breakers.set(connectionId, { failures, openUntil });
  }

  /** Whether this call was already answered "nothing found". */
  isKnownClean(digest: string): boolean {
    return this.clean.has(digest);
  }

  rememberClean(digest: string): void {
    this.clean.set(digest, true);
  }
}
