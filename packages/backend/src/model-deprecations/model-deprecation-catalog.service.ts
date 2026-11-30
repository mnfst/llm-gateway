import { Injectable, Logger, type OnModuleInit } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { parseModelDeprecationCatalog } from './model-deprecation-catalog.parser';
import { describeDeprecation, utcDay } from './model-deprecation-level';
import { matchCatalogModel } from './model-deprecation-matcher';
import type { ModelDeprecation, ModelDeprecationCatalog } from './model-deprecation.types';
import { readCappedText } from './read-capped-text';

export const MODEL_DEPRECATIONS_DEFAULT_URL = 'https://manifest.build/models/catalog.json';
const FETCH_TIMEOUT_MS = 10_000;
/** Sanity bound on the payload: the catalogue is a few hundred short entries. */
export const MODEL_DEPRECATIONS_MAX_BYTES = 4 * 1024 * 1024;
/** A copy confirmed less than this long ago is not fetched again. */
const REFRESH_INTERVAL_MS = 23 * 60 * 60 * 1000;

/**
 * Keeps the public model deprecation catalogue in memory.
 *
 * The catalogue is one static JSON file. The gateway reads it with a plain GET
 * that carries nothing about the install: no instance id, no model names, no
 * credentials. There is no bundled copy, so until the first successful fetch
 * (or when `MODEL_DEPRECATIONS_DISABLED=true`) every lookup answers null and
 * the dashboard shows nothing.
 */
@Injectable()
export class ModelDeprecationCatalogService implements OnModuleInit {
  private readonly logger = new Logger(ModelDeprecationCatalogService.name);
  private catalog: ModelDeprecationCatalog | null = null;
  private etag: string | null = null;
  private refreshInFlight: Promise<boolean> | null = null;
  /** When the current copy was last confirmed (a 200 or a 304). */
  private lastConfirmedAt: number | null = null;
  /** True from the first failed refresh until the next one that succeeds. */
  private failing = false;

  onModuleInit(): void {
    // Not awaited, so a slow catalogue host cannot delay app.listen().
    // refreshCatalog never rejects.
    void this.refreshCatalog();
  }

  /**
   * Ticks hourly but fetches about once a day: a confirmed copy is kept for
   * 23 hours, while a failed fetch (including the one at boot) is retried on
   * the next tick instead of leaving the feature dark until tomorrow.
   */
  @Cron('23 * * * *')
  async scheduledRefresh(): Promise<void> {
    const confirmedAt = this.lastConfirmedAt;
    if (confirmedAt !== null && Date.now() - confirmedAt < REFRESH_INTERVAL_MS) return;
    await this.refreshCatalog();
  }

  /**
   * Fetch the catalogue and swap it in once it has been validated. Any failure
   * keeps the previous copy. Never rejects. Resolves true when a new copy was
   * applied.
   */
  refreshCatalog(): Promise<boolean> {
    if (isDisabled()) return Promise.resolve(false);
    // Concurrent callers share one request instead of racing the swap.
    if (this.refreshInFlight) return this.refreshInFlight;
    this.refreshInFlight = this.fetchAndSwap()
      .then((applied) => {
        this.failing = false;
        this.lastConfirmedAt = Date.now();
        return applied;
      })
      .catch((err: unknown) => {
        this.reportFailure(err);
        return false;
      })
      .finally(() => {
        this.refreshInFlight = null;
      });
    return this.refreshInFlight;
  }

  private async fetchAndSwap(): Promise<boolean> {
    const url = process.env.MODEL_DEPRECATIONS_URL || MODEL_DEPRECATIONS_DEFAULT_URL;
    const response = await fetch(url, {
      headers: this.etag ? { 'if-none-match': this.etag } : undefined,
      signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
    });
    if (response.status === 304) return false;
    if (!response.ok) throw new Error(`the server answered ${response.status}`);

    const body = await readCappedText(response, MODEL_DEPRECATIONS_MAX_BYTES);
    const catalog = parseModelDeprecationCatalog(JSON.parse(body) as unknown);

    this.catalog = catalog;
    this.etag = response.headers.get('etag');
    this.logger.log(
      `Model deprecation catalogue refreshed: ${catalog.modelCount} models, ` +
        `${catalog.providers.size} providers`,
    );
    return true;
  }

  /** Warn once per outage: the first failure is worth a line, the hourly repeats are noise. */
  private reportFailure(err: unknown): void {
    if (!this.failing) {
      const reason = err instanceof Error ? err.message : String(err);
      const kept = this.catalog ? 'keeping the previous copy' : 'no copy loaded yet';
      this.logger.warn(
        `Model deprecation catalogue refresh failed (${reason}); ${kept}, retrying hourly`,
      );
    }
    this.failing = true;
  }

  /** False until a catalogue has been loaded, and always when the feature is disabled. */
  hasData(): boolean {
    return this.catalog !== null;
  }

  /**
   * The deprecation of a model as the gateway names it (`providerId` is a
   * registry id or alias, `modelName` the id stored on a route), or null when
   * the catalogue does not list it.
   */
  find(providerId: string, modelName: string, now: Date = new Date()): ModelDeprecation | null {
    const catalog = this.catalog;
    if (!catalog) return null;
    const match = matchCatalogModel(catalog, providerId, modelName);
    if (!match) return null;
    return describeDeprecation(match.model, match.provider.name, utcDay(now), catalog.imminentDays);
  }
}

function isDisabled(): boolean {
  const value = (process.env.MODEL_DEPRECATIONS_DISABLED || '').trim().toLowerCase();
  return value === 'true' || value === '1';
}
