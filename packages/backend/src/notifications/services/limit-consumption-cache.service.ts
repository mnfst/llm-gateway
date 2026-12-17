import { Injectable, Logger } from '@nestjs/common';
import { LimitConsumptionQueries } from './limit-consumption-queries';
import { limitTargetKey, type LimitTarget } from '../limit-target';
import { TtlCache } from '../../common/utils/ttl-cache';
import { toLocalSqlTimestamp } from '../../common/utils/postgres-sql';

/** How far behind "now" a base stops: the delta re-reads at least this much on every check. */
export const CONSUMPTION_BASE_LAG_MS = 15 * 60_000;
/** How long a base is reused before it is summed again. */
export const CONSUMPTION_BASE_TTL_MS = 15 * 60_000;
const MAX_BASES = 10_000;

interface ConsumptionBase {
  /** The spend from the period start up to (excluding) the watermark. */
  sum: number;
  /** Local `YYYY-MM-DD HH:MM:SS`, the start of the range the delta reads. */
  watermark: string;
}

/** One target's spend over a range, and the identity its cached base is stored under. */
interface Counter {
  identity: string;
  sum: (from: string, to: string) => Promise<number>;
}

/**
 * Where a base stops: CONSUMPTION_BASE_LAG_MS before now, never before the
 * period start, and never after the local time of now. Stored timestamps are
 * local wall-clock strings, so on a fall-back night "15 minutes ago" can read
 * later than "now"; capping at now keeps the delta range from inverting, and
 * every attempt recorded from now on in the delta.
 */
export function consumptionWatermark(
  periodStart: string,
  nowMs: number,
  format: (d: Date) => string = toLocalSqlTimestamp,
): string {
  const now = format(new Date(nowMs));
  const lagged = format(new Date(nowMs - CONSUMPTION_BASE_LAG_MS));
  const capped = lagged < now ? lagged : now;
  // Both are `YYYY-MM-DD HH:MM:SS` strings, so the larger string is the later time.
  return capped > periodStart ? capped : periodStart;
}

/**
 * The consumption a block limit checks on every proxied request, without
 * re-reading the whole period each time: a cached base (period start up to a
 * watermark 15 minutes back) plus a delta read fresh from the database
 * (watermark up to now) through the (tenant_id, timestamp) indexes.
 *
 * A key's base is stored under the id of the live key of that name, resolved
 * on every check: a key deleted and re-created under the same name, or a
 * rename, starts a new base, so spend never carries across key identities.
 *
 * The check stays exact for everything recorded in the last 15 minutes, so a
 * request right after the spend that crosses a limit is blocked. The one
 * inexactness: a Provider Attempt carries the time it started (`startedAt` in
 * ProxyMessageRecorder) but is written when it finishes, so an attempt that
 * ran longer than the lag lands behind the watermark of a base built while it
 * ran, and is missed until that base is rebuilt (at most 15 minutes later).
 *
 * The alert cron keeps reading consumptionOf directly: it runs once an hour.
 */
@Injectable()
export class LimitConsumptionCacheService {
  private readonly logger = new Logger(LimitConsumptionCacheService.name);
  // The promise is cached, so concurrent checks on a cold key share one base query.
  private readonly bases = new TtlCache<string, Promise<ConsumptionBase>>({
    maxSize: MAX_BASES,
    ttlMs: CONSUMPTION_BASE_TTL_MS,
  });

  constructor(private readonly queries: LimitConsumptionQueries) {}

  async read(
    tenantId: string,
    target: LimitTarget,
    metric: 'tokens' | 'cost',
    periodStart: string,
    periodEnd: string,
  ): Promise<number> {
    const counter = await this.counterFor(tenantId, target, metric);
    const key = [tenantId, counter.identity, metric, periodStart].join('|');
    const base = await this.baseFor(key, counter, periodStart);
    const started = Date.now();
    const delta = await counter.sum(base.watermark, periodEnd);
    this.logger.debug(`delta ${key} from ${base.watermark}: ${Date.now() - started} ms`);
    return base.sum + delta;
  }

  private async counterFor(
    tenantId: string,
    target: LimitTarget,
    metric: 'tokens' | 'cost',
  ): Promise<Counter> {
    if (target.type === 'tag') {
      return {
        identity: limitTargetKey(target),
        sum: (from, to) =>
          this.queries.getTagConsumption(
            tenantId,
            target.tagName,
            target.tagValue,
            metric,
            from,
            to,
          ),
      };
    }
    const keyId = await this.queries.resolveKeyId(tenantId, target.agentName);
    return {
      identity: `${limitTargetKey(target)}#${keyId ?? 'no-live-key'}`,
      sum: (from, to) =>
        this.queries.getKeyConsumption(tenantId, target.agentName, keyId, metric, from, to),
    };
  }

  private baseFor(key: string, counter: Counter, periodStart: string): Promise<ConsumptionBase> {
    const cached = this.bases.get(key);
    if (cached) return cached;
    const build = this.buildBase(key, counter, periodStart);
    this.bases.set(key, build);
    // A failed base is not kept: the next check builds it again.
    build.catch(() => {
      if (this.bases.get(key) === build) this.bases.delete(key);
    });
    return build;
  }

  private async buildBase(
    key: string,
    counter: Counter,
    periodStart: string,
  ): Promise<ConsumptionBase> {
    const watermark = consumptionWatermark(periodStart, Date.now());
    if (watermark === periodStart) return { sum: 0, watermark };
    const started = Date.now();
    const sum = await counter.sum(periodStart, watermark);
    this.logger.debug(`base ${key} ${periodStart}..${watermark}: ${Date.now() - started} ms`);
    return { sum, watermark };
  }
}
