import { Inject, Injectable, Logger, Optional, type OnModuleInit } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { InstallMetadata } from '../entities/install-metadata.entity';
import { PROVIDER_BY_ID_OR_ALIAS } from '../common/constants/providers';
import { isSelfHosted } from '../common/utils/detect-self-hosted';
import { readCappedText } from '../model-deprecations/read-capped-text';
import { buildTelemetryConfig, readManifestVersion } from '../telemetry/telemetry.config';
import { SINGLETON_ID } from '../telemetry/install-id.service';
import type { CompatibleEndpoint } from '../common/utils/compatible-endpoint';
import { bundledProviders } from './bundled-providers';
import { compatibleEndpointOf } from './provider-offer';
import { catalogKey, parseModelCatalog } from './model-catalog.parser';
import { assertSignedBy, trustedKeys } from './model-catalog-signature';
import { ModelCatalogStore, type SignedCatalog } from './model-catalog.store';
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
 * The last applied copy is kept in the database and read back at startup, so a
 * restart while the catalog host is unreachable changes nothing. With no copy
 * at all, or with `MODEL_CATALOG_DISABLED=true`, every lookup answers empty and
 * the gateway runs on its built-in lists.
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
    // By token: `| null` hides the class from the injector, which then passes nothing.
    @Inject(ModelCatalogStore)
    private readonly store: ModelCatalogStore | null = null,
  ) {}

  async onModuleInit(): Promise<void> {
    await this.restore();
    // Not awaited: a slow catalog host must never delay app.listen().
    void this.refresh();
  }

  /** Start from the copy the last run saved, checked like a fresh one. */
  private async restore(): Promise<void> {
    if (isDisabled() || !this.store) return;
    try {
      const saved = await this.store.load(catalogUrl(), MODEL_CATALOG_MAX_BYTES);
      if (saved) this.apply(saved);
    } catch (err) {
      this.logger.warn(`Could not read the saved model catalog: ${String(err)}`);
    }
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
    const fetched: SignedCatalog = {
      body: await readCappedText(response, MODEL_CATALOG_MAX_BYTES),
      signature: response.headers.get('x-catalog-signature') ?? '',
      etag: response.headers.get('etag'),
    };
    if (!this.apply(fetched)) return false;
    await this.store?.save(catalogUrl(), fetched).catch((err: unknown) => {
      this.logger.warn(`Could not save the model catalog: ${String(err)}`);
    });
    return true;
  }

  /** Swap in a signed copy. Throws when it is not valid; false when it is not newer than the current one. */
  private apply({ body, signature, etag }: SignedCatalog): boolean {
    assertSignedBy(body, signature, trustedKeys());
    const catalog = parseModelCatalog(JSON.parse(body) as unknown);
    const age = this.catalog ? compareDates(catalog, this.catalog) : 1;
    if (age < 0) return false;
    this.etag = etag;
    if (age === 0) return false;
    this.catalog = catalog;
    this.logger.log(`Model catalog v${catalog.version} loaded: ${catalog.modelCount} models`);
    for (const listener of this.listeners) this.notify(listener, catalog);
    return true;
  }

  private notify(listener: CatalogListener, catalog: ModelCatalog): void {
    void Promise.resolve()
      .then(() => listener(catalog))
      .catch((err: unknown) => this.logger.warn(`Model catalog listener failed: ${String(err)}`));
  }

  /** Called with the loaded catalog, if any, and with every version applied after it (not on a 304). */
  onChange(listener: CatalogListener): void {
    this.listeners.add(listener);
    if (this.catalog) this.notify(listener, this.catalog);
  }

  /** The catalog's providers, or null when no catalog is loaded. */
  providers(): readonly CatalogProviderEntry[] | null {
    return this.catalog ? [...this.catalog.providers.values()] : null;
  }

  /**
   * One provider by id, read from the copy shipped with this release while no
   * catalog is loaded. Null for an id the catalog does not list.
   */
  provider(id: string): CatalogProviderEntry | null {
    return (this.catalog?.providers ?? bundledProviders()).get(id.trim().toLowerCase()) ?? null;
  }

  /** Where to reach a provider this gateway has no code for; null for any other id. */
  compatibleEndpoint(id: string): CompatibleEndpoint | null {
    const provider = this.provider(id);
    return provider && compatibleEndpointOf(provider);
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
    const id = PROVIDER_BY_ID_OR_ALIAS.get(providerId.toLowerCase())?.id ?? providerId;
    return this.catalog?.models.get(catalogKey(id, authType)) ?? [];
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

/**
 * Negative when `next` is older than `current`: a signed document can be served
 * again later, so an older one is refused. The signed date decides; the version
 * number would block a catalog that restarts its count.
 */
function compareDates(next: ModelCatalog, current: ModelCatalog): number {
  return Date.parse(next.generatedAt) - Date.parse(current.generatedAt);
}

function catalogUrl(): string {
  return process.env.MODEL_CATALOG_URL?.trim() || MODEL_CATALOG_DEFAULT_URL;
}

function isDisabled(): boolean {
  const value = (process.env.MODEL_CATALOG_DISABLED || '').trim().toLowerCase();
  return value === 'true' || value === '1';
}
