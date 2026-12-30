import { Injectable, Logger, Optional, type OnModuleInit } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { InstallMetadata } from '../entities/install-metadata.entity';
import { isSelfHosted } from '../common/utils/detect-self-hosted';
import { readCappedText } from '../model-deprecations/read-capped-text';
import { buildTelemetryConfig, readManifestVersion } from '../telemetry/telemetry.config';
import { SINGLETON_ID } from '../telemetry/install-id.service';
import { catalogKey, parseModelCatalog } from './model-catalog.parser';
import { assertSignedBy, trustedKeys } from './model-catalog-signature';
import type {
  CatalogModelEntry,
  CatalogProviderEntry,
  ModelCatalog,
  ModelCatalogStatus,
} from './model-catalog.types';

export type CatalogListener = (catalog: ModelCatalog) => unknown;

export const MODEL_CATALOG_DEFAULT_URL = 'https://catalog.manifest.build/v1/catalog';
export const MODEL_CATALOG_MAX_BYTES = 16 * 1024 * 1024;
const FETCH_TIMEOUT_MS = 15_000;
/** Counted from the last try, so installs spread over the minutes instead of all asking at once. */
const REFRESH_INTERVAL_MS = 5 * 60 * 1000;

/**
 * Keeps Manifest's model catalog in memory: which models each provider offers
 * on each way of connecting, revalidated every 5 minutes with `If-None-Match`
 * (an unchanged catalog costs a 304), so an edit in Manifest's catalog reaches
 * the gateway within minutes.
 *
 * Purely additive. Until a copy loads, when `MODEL_CATALOG_DISABLED=true`, or
 * when the catalog host is unreachable, every lookup answers empty and the
 * gateway runs on its built-in lists exactly as before.
 *
 * A snapshot is applied only when its Ed25519 signature verifies against a
 * pinned key (see model-catalog-signature.ts).
 *
 * The request carries the Manifest version and deployment mode. A self-hosted
 * install also sends its anonymous telemetry install id, and only while
 * telemetry is on: `MANIFEST_TELEMETRY_DISABLED=1` keeps it out.
 */
@Injectable()
export class ModelCatalogService implements OnModuleInit {
  private readonly logger = new Logger(ModelCatalogService.name);
  private catalog: ModelCatalog | null = null;
  private etag: string | null = null;
  private fetchedAt: number | null = null;
  private triedAt: number | null = null;
  private lastError: string | null = null;
  private inFlight: Promise<boolean> | null = null;
  private readonly listeners = new Set<CatalogListener>();

  constructor(
    @Optional()
    @InjectRepository(InstallMetadata)
    private readonly installs: Repository<InstallMetadata> | null = null,
  ) {}

  onModuleInit(): void {
    // Not awaited: a slow catalog host must never delay app.listen().
    void this.refresh();
  }

  @Cron('* * * * *')
  async scheduledRefresh(): Promise<void> {
    if (this.triedAt !== null && Date.now() - this.triedAt < REFRESH_INTERVAL_MS) return;
    await this.refresh();
  }

  /** Fetch and swap in a validated copy. Never rejects; true when a new copy was applied. */
  refresh(): Promise<boolean> {
    if (isDisabled()) return Promise.resolve(false);
    this.triedAt = Date.now();
    this.inFlight ??= this.fetchAndSwap()
      .then((applied) => {
        this.fetchedAt = Date.now();
        this.lastError = null;
        return applied;
      })
      .catch((err: unknown) => {
        const reason = err instanceof Error ? err.message : String(err);
        if (this.lastError === null) {
          const kept = this.catalog ? 'keeping the previous copy' : 'using built-in model lists';
          this.logger.warn(
            `Model catalog refresh failed (${reason}); ${kept}, retrying every 5 minutes`,
          );
        }
        this.lastError = reason;
        return false;
      })
      .finally(() => {
        this.inFlight = null;
      });
    return this.inFlight;
  }

  private async fetchAndSwap(): Promise<boolean> {
    const response = await fetch(catalogUrl(), {
      headers: await this.requestHeaders(),
      signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
      redirect: 'error',
    });
    if (response.status === 304) return false;
    if (!response.ok) throw new Error(`the server answered ${response.status}`);
    const body = await readCappedText(response, MODEL_CATALOG_MAX_BYTES);
    assertSignedBy(body, response.headers.get('x-catalog-signature'), trustedKeys());
    const catalog = parseModelCatalog(JSON.parse(body) as unknown);
    if (this.catalog && catalog.version < this.catalog.version) return false;
    this.catalog = catalog;
    this.etag = response.headers.get('etag');
    this.logger.log(`Model catalog v${catalog.version} loaded: ${catalog.modelCount} models`);
    for (const listener of this.listeners) {
      void Promise.resolve()
        .then(() => listener(catalog))
        .catch((err: unknown) => this.logger.warn(`Model catalog listener failed: ${String(err)}`));
    }
    return true;
  }

  /** Called with every newly applied catalog version (not on a 304). */
  onChange(listener: CatalogListener): void {
    this.listeners.add(listener);
  }

  /** The catalog's providers, or null when no catalog is loaded. */
  providers(): readonly CatalogProviderEntry[] | null {
    return this.catalog ? [...this.catalog.providers.values()] : null;
  }

  private async requestHeaders(): Promise<Record<string, string>> {
    const headers: Record<string, string> = {
      accept: 'application/json',
      'x-manifest-version': readManifestVersion(),
      'x-manifest-mode': isSelfHosted() ? 'selfhosted' : 'cloud',
    };
    if (this.etag) headers['if-none-match'] = this.etag;
    const instance = await this.installId();
    if (instance) headers['x-manifest-instance'] = instance;
    return headers;
  }

  /** The existing telemetry install id; never minted here, never sent when telemetry is off. */
  private async installId(): Promise<string | null> {
    if (!isSelfHosted() || !buildTelemetryConfig().enabled || !this.installs) return null;
    try {
      const row = await this.installs.findOne({ where: { id: SINGLETON_ID } });
      return row?.install_id ?? null;
    } catch {
      return null;
    }
  }

  /** The loaded catalog version, or null before the first load. */
  version(): number | null {
    return this.catalog?.version ?? null;
  }

  /** Models the catalog lists for a provider connection (empty when it has none). */
  modelsFor(providerId: string, authType: string): readonly CatalogModelEntry[] {
    return this.catalog?.models.get(catalogKey(providerId, authType)) ?? [];
  }

  status(): ModelCatalogStatus {
    const catalog = this.catalog;
    return {
      enabled: !isDisabled(),
      url: catalogUrl(),
      loaded: catalog !== null,
      version: catalog?.version ?? null,
      generatedAt: catalog?.generatedAt ?? null,
      fetchedAt: this.fetchedAt === null ? null : new Date(this.fetchedAt).toISOString(),
      models: catalog?.modelCount ?? 0,
      providers: catalog?.providers.size ?? 0,
      lastError: this.lastError,
    };
  }
}

function catalogUrl(): string {
  return process.env.MODEL_CATALOG_URL?.trim() || MODEL_CATALOG_DEFAULT_URL;
}

function isDisabled(): boolean {
  const value = (process.env.MODEL_CATALOG_DISABLED || '').trim().toLowerCase();
  return value === 'true' || value === '1';
}
