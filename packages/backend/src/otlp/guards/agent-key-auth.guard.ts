import {
  CanActivate,
  ExecutionContext,
  HttpStatus,
  Injectable,
  Logger,
  OnModuleDestroy,
  OnModuleInit,
  UnauthorizedException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { createHmac, randomBytes } from 'crypto';
import { Request } from 'express';
import { AgentApiKey } from '../../entities/agent-api-key.entity';
import {
  IngestionContext,
  RequestWithManifestErrorContext,
} from '../interfaces/ingestion-context.interface';
import { verifyKey, keyPrefix as computePrefix } from '../../common/utils/hash.util';
import { API_KEY_PREFIX } from '../../common/constants/api-key.constants';
import { isLoopbackPeer } from '../../common/utils/local-ip';
import { ManifestError } from '../../common/errors/manifest-error';
import { CurrentKeyRow, DevLoopbackContext } from './dev-loopback-key';
const MIN_TOKEN_LENGTH = 12;

// The auth caches live in this process only, so a salt drawn at boot is
// enough: entries are never compared across processes or restarts.
const CACHE_KEY_SALT = randomBytes(32);

/**
 * The in-memory cache key for an agent key: HMAC-SHA256 keyed by the token
 * over a per-process salt. Deterministic within the process, so
 * invalidateCache(token) finds the entry, and never the token itself. Agent
 * keys are random high-entropy strings, so a fast keyed hash is enough here
 * (no password KDF on the hot path); the stored `key_hash` stays scrypt.
 */
export function agentKeyCacheKey(token: string): string {
  return createHmac('sha256', token).update(CACHE_KEY_SALT).digest('hex');
}

/**
 * The caller's credential: `Authorization` first, then `x-api-key`, which is
 * where Anthropic's SDKs (and tools built on them) send the key by default.
 */
function readCredential(request: Request): string | undefined {
  const authHeader = request.headers['authorization'];
  if (authHeader) return authHeader;
  const apiKey = request.headers['x-api-key'];
  return typeof apiKey === 'string' && apiKey ? apiKey : undefined;
}

interface CachedKey {
  keyId: string;
  tenantId: string;
  agentId: string;
  agentName: string;
  userId: string | null;
  // When this cache entry stops being trusted (the 5-min cache TTL).
  expiresAt: number;
  // The API key's OWN expiry (epoch ms) copied off the DB row, or null when
  // the key never expires. Distinct from `expiresAt`: a key can be set to
  // expire while still inside the cache TTL window, so the fast path must
  // honor this independently instead of trusting the cache entry until the
  // TTL lapses.
  keyExpiresAt: number | null;
}

@Injectable()
export class AgentKeyAuthGuard implements CanActivate, OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(AgentKeyAuthGuard.name);
  // STATIC on purpose: Nest instantiates class-referenced @UseGuards enhancers
  // per host module, so the proxy controllers and the OtlpModule export are
  // DIFFERENT guard instances. Instance-level maps let a rotated key keep
  // authenticating from another instance's warm cache for up to CACHE_TTL_MS;
  // sharing the maps process-wide makes invalidateCache()/clearCache() reach
  // every instance.
  private static cache = new Map<string, CachedKey>();
  private readonly devLoopback: DevLoopbackContext;
  // 5 min TTL amortizes the expensive prefix lookup and hash verification.
  // Cache hits still verify the key row is active, so rotation and deletion
  // take effect across replicas without waiting for this TTL.
  private readonly CACHE_TTL_MS = 5 * 60 * 1000;
  private readonly MAX_CACHE_SIZE = 10_000;
  // Maps a rejected token's hash to when its rejection stops being trusted.
  // Without this, every request bearing a wrong/revoked mnfst_ key runs a
  // fresh indexed DB lookup AND emits a warn log — so a single misconfigured
  // agent in a retry loop sustains DB load and floods the logs indefinitely.
  // The TTL is deliberately much shorter than CACHE_TTL_MS so a key that gets
  // created or reactivated starts working quickly; key mutations also clear
  // this via clearCache()/invalidateCache(), so a created key is never stuck.
  private static negativeCache = new Map<string, number>();
  private readonly NEGATIVE_CACHE_TTL_MS = 30 * 1000;
  private readonly MAX_NEGATIVE_CACHE_SIZE = 10_000;
  private readonly cleanupTimer: ReturnType<typeof setInterval>;

  constructor(
    @InjectRepository(AgentApiKey)
    private readonly keyRepo: Repository<AgentApiKey>,
    private readonly configService: ConfigService,
  ) {
    this.devLoopback = new DevLoopbackContext(keyRepo, this.CACHE_TTL_MS, (keyId) =>
      this.readCurrentKey(keyId),
    );
    this.cleanupTimer = setInterval(() => this.evictExpired(), 60_000);
    if (typeof this.cleanupTimer === 'object' && 'unref' in this.cleanupTimer) {
      this.cleanupTimer.unref();
    }
  }

  async onModuleInit(): Promise<void> {
    // Pre-migration API keys were hashed with a static salt
    // ("manifest-api-key-salt"). The verifyKey path still accepts them for
    // backward compatibility, but a leaked DB backup gives an attacker a
    // rainbow-table head start. Surface a one-shot warning so operators
    // know to rotate them via the dashboard.
    try {
      const legacyCount = await this.keyRepo
        .createQueryBuilder('k')
        .where("k.key_hash NOT LIKE '%:%'")
        .andWhere('k.is_active = true')
        .getCount();
      if (legacyCount > 0) {
        this.logger.warn(
          `${legacyCount} active agent API key(s) still use the legacy static-salt hash. ` +
            'Rotate them in the dashboard (Agent → Rotate Key) when convenient.',
        );
      }
    } catch (err) {
      // Don't block boot on this informational check (e.g. fresh DB before
      // migrations run on the very first boot of an old install).
      this.logger.debug(`Legacy hash audit skipped: ${(err as Error).message}`);
    }
  }

  onModuleDestroy(): void {
    clearInterval(this.cleanupTimer);
    // The caches are static, so they outlive the instance and leak across
    // application contexts (test isolation, and any repeated Nest bootstrap in
    // one process). Tearing the module down clears them.
    this.clearCache();
  }

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest<Request>();
    const authHeader = readCredential(request);

    // Use socket.remoteAddress (TCP peer) — request.ip honors X-Forwarded-For
    // and is spoofable when `trust proxy` is enabled.
    const isDevLoopback =
      this.configService.get<string>('app.nodeEnv') === 'development' && isLoopbackPeer(request);

    if (!authHeader) {
      if (await this.handleDevLoopback(request, isDevLoopback)) return true;
      this.logger.warn(`Request without auth from ${request.ip}`);
      throw new UnauthorizedException('Authorization header required');
    }

    const token = authHeader.startsWith('Bearer ') ? authHeader.slice(7) : authHeader;

    if (!token) {
      throw new UnauthorizedException('Empty token');
    }

    if (!token.startsWith(API_KEY_PREFIX)) {
      if (await this.handleDevLoopback(request, isDevLoopback)) return true;
      throw new UnauthorizedException('Invalid API key format');
    }

    if (token.length < MIN_TOKEN_LENGTH) {
      throw new UnauthorizedException('Invalid API key format');
    }

    return this.validateMnfstToken(request, token);
  }

  invalidateCache(key: string) {
    const hashed = agentKeyCacheKey(key);
    AgentKeyAuthGuard.cache.delete(hashed);
    // Drop any negative entry too, so re-creating or rotating a key that was
    // briefly rejected (e.g. a client raced ahead of key creation) takes
    // effect immediately instead of waiting out the negative TTL.
    AgentKeyAuthGuard.negativeCache.delete(hashed);
  }

  clearCache() {
    AgentKeyAuthGuard.cache.clear();
    AgentKeyAuthGuard.negativeCache.clear();
  }

  private setContext(request: Request, ctx: IngestionContext): void {
    (request as Request & { ingestionContext: IngestionContext }).ingestionContext = ctx;
  }

  private async handleDevLoopback(request: Request, isDevLoopback: boolean): Promise<boolean> {
    if (!isDevLoopback) return false;
    const devCtx = await this.devLoopback.resolve();
    if (!devCtx) return false;
    this.setContext(request, devCtx);
    return true;
  }

  private async validateMnfstToken(request: Request, token: string): Promise<boolean> {
    const hashed = agentKeyCacheKey(token);
    const now = Date.now();

    // Negative cache first: a recently-rejected token short-circuits here
    // without touching the DB or emitting a log line. This is what collapses
    // a wrong/revoked-key storm to one DB lookup + one warn per TTL window.
    const negativeExpiry = AgentKeyAuthGuard.negativeCache.get(hashed);
    if (negativeExpiry !== undefined && negativeExpiry > now) {
      // LRU touch — re-insert to move to tail of insertion order.
      AgentKeyAuthGuard.negativeCache.delete(hashed);
      AgentKeyAuthGuard.negativeCache.set(hashed, negativeExpiry);
      throw new UnauthorizedException('Invalid API key');
    }
    if (negativeExpiry !== undefined) {
      // Stale negative entry — drop it and re-check against the DB so a key
      // that has since been created/reactivated can authenticate again.
      AgentKeyAuthGuard.negativeCache.delete(hashed);
    }

    const cached = AgentKeyAuthGuard.cache.get(hashed);
    // A key whose own expiry has passed must stop authenticating immediately,
    // even if its cache entry is still inside the 5-min TTL. Drop the stale
    // entry and fall through to the DB path (which re-checks expiry and rejects
    // with "API key expired") rather than honoring it here.
    if (cached && cached.keyExpiresAt !== null && cached.keyExpiresAt <= now) {
      AgentKeyAuthGuard.cache.delete(hashed);
    } else if (cached && cached.expiresAt > now) {
      // One query by primary key (C15): the activity check the cache hit always
      // ran, plus the key's current name and tags, so a rename or a tag
      // change applies from the next request on every instance.
      let current: CurrentKeyRow | undefined;
      try {
        current = await this.readCurrentKey(cached.keyId);
      } catch (err) {
        throw this.keyCheckFailed('activity recheck', err);
      }
      if (!current) {
        AgentKeyAuthGuard.cache.delete(hashed);
        this.rememberInvalid(hashed);
        throw new UnauthorizedException('Invalid API key');
      }
      // LRU touch — re-insert to move to tail of insertion order
      AgentKeyAuthGuard.cache.delete(hashed);
      AgentKeyAuthGuard.cache.set(hashed, cached);
      // A fresh object per request: the cached entry is never mutated.
      this.setContext(request, {
        tenantId: cached.tenantId,
        agentId: cached.agentId,
        agentName: current.agent_name,
        userId: cached.userId,
        tags: current.tags ?? {},
      });
      return true;
    }

    const prefix = computePrefix(token);
    const candidates = await this.keyRepo
      .createQueryBuilder('k')
      .select([
        'k.id',
        'k.key_hash',
        'k.tenant_id',
        'k.agent_id',
        'k.expires_at',
        'a.name',
        'a.tags',
        't.owner_user_id',
      ])
      .leftJoin('k.agent', 'a')
      .leftJoin('k.tenant', 't')
      .where('k.key_prefix = :prefix', { prefix })
      .andWhere('k.is_active = true')
      .andWhere('a.deleted_at IS NULL')
      .getMany()
      .catch((err: unknown) => {
        throw this.keyCheckFailed('lookup', err);
      });

    const keyRecord = candidates.find((c) => verifyKey(token, c.key_hash));

    if (!keyRecord) {
      // Remember the rejection so an identical repeat is served from the
      // negative cache (no DB, no log) until the short TTL lapses.
      this.rememberInvalid(hashed);
      // Log only the fixed prefix — even leaking the next character or two
      // narrows the search space if these warnings end up in a SIEM that
      // retains them indefinitely.
      this.logger.warn(`Rejected unknown agent key (prefix: ${API_KEY_PREFIX}...)`);
      throw new UnauthorizedException('Invalid API key');
    }

    // The candidate query left-joins agent + tenant. If either relation fails
    // to hydrate — e.g. the agent is soft-deleted in the race between the query
    // above and the dereference below — reading keyRecord.agent.name /
    // keyRecord.tenant.owner_user_id would throw a TypeError and surface a 500
    // that leaks an internal error. Treat an unhydrated relation as an invalid
    // key: remember the rejection (so an identical retry is served from the
    // negative cache) and return a clean 401.
    if (!keyRecord.agent || !keyRecord.tenant) {
      this.rememberInvalid(hashed);
      this.logger.warn(
        `Rejected agent key with unhydrated relations (prefix: ${API_KEY_PREFIX}...)`,
      );
      throw new UnauthorizedException('Invalid API key');
    }

    if (keyRecord.expires_at && new Date(keyRecord.expires_at) < new Date()) {
      // An expired key still identifies its agent, so this rejection is the one
      // auth failure Manifest can attribute and record (M004). The other four
      // (M001–M003, M005) never resolve a tenant and stay unrecorded — see
      // UNRECORDABLE_MANIFEST_CODES.
      (request as Request & RequestWithManifestErrorContext).manifestErrorContext = {
        tenantId: keyRecord.tenant_id,
        agentId: keyRecord.agent_id,
        agentName: keyRecord.agent.name,
        userId: keyRecord.tenant.owner_user_id,
        tags: keyRecord.agent.tags ?? {},
      };
      throw new UnauthorizedException('API key expired');
    }

    this.keyRepo
      .createQueryBuilder()
      .update(AgentApiKey)
      .set({ last_used_at: () => 'CURRENT_TIMESTAMP' })
      .where('id = :id', { id: keyRecord.id })
      .execute()
      .catch((err: Error) => this.logger.warn(`Failed to update last_used_at: ${err.message}`));

    this.evictExpired();
    while (AgentKeyAuthGuard.cache.size >= this.MAX_CACHE_SIZE) {
      const firstKey = AgentKeyAuthGuard.cache.keys().next().value;
      if (firstKey === undefined) break;
      AgentKeyAuthGuard.cache.delete(firstKey);
    }

    AgentKeyAuthGuard.cache.set(hashed, {
      keyId: keyRecord.id,
      tenantId: keyRecord.tenant_id,
      agentId: keyRecord.agent_id,
      agentName: keyRecord.agent.name,
      userId: keyRecord.tenant.owner_user_id,
      expiresAt: Date.now() + this.CACHE_TTL_MS,
      keyExpiresAt: keyRecord.expires_at ? new Date(keyRecord.expires_at).getTime() : null,
    });

    this.setContext(request, {
      tenantId: keyRecord.tenant_id,
      agentId: keyRecord.agent_id,
      agentName: keyRecord.agent.name,
      userId: keyRecord.tenant.owner_user_id,
      tags: keyRecord.agent.tags ?? {},
    });

    return true;
  }

  /**
   * The query that checks the key failed, so nothing is known about the key.
   * The request is still refused, but as a temporary fault on our side (M500):
   * "Invalid API key" would tell the caller to replace a key that works. The
   * caches are left alone, so the key works again as soon as the database does.
   */
  private keyCheckFailed(step: string, err: unknown): ManifestError {
    this.logger.warn(`Agent-key ${step} failed: ${(err as Error).message}`);
    return new ManifestError('M500', HttpStatus.SERVICE_UNAVAILABLE);
  }

  /** The current name and tags of an active key of a live agent, by key id. */
  private readCurrentKey(keyId: string): Promise<CurrentKeyRow | undefined> {
    return this.keyRepo
      .createQueryBuilder('k')
      .select('a.name', 'agent_name')
      .addSelect('a.tags', 'tags')
      .innerJoin('k.agent', 'a')
      .where('k.id = :id', { id: keyId })
      .andWhere('k.is_active = true')
      .andWhere('a.deleted_at IS NULL')
      .getRawOne<CurrentKeyRow>();
  }

  private rememberInvalid(hashed: string): void {
    this.evictExpired();
    while (AgentKeyAuthGuard.negativeCache.size >= this.MAX_NEGATIVE_CACHE_SIZE) {
      const firstKey = AgentKeyAuthGuard.negativeCache.keys().next().value;
      if (firstKey === undefined) break;
      AgentKeyAuthGuard.negativeCache.delete(firstKey);
    }
    AgentKeyAuthGuard.negativeCache.set(hashed, Date.now() + this.NEGATIVE_CACHE_TTL_MS);
  }

  private evictExpired() {
    const now = Date.now();
    for (const [key, entry] of AgentKeyAuthGuard.cache) {
      if (entry.expiresAt <= now) AgentKeyAuthGuard.cache.delete(key);
    }
    for (const [key, expiresAt] of AgentKeyAuthGuard.negativeCache) {
      if (expiresAt <= now) AgentKeyAuthGuard.negativeCache.delete(key);
    }
  }
}
