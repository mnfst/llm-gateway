import { Injectable, Logger } from '@nestjs/common';
import { NotificationRulesService } from './notification-rules.service';
import { consumptionOf, limitTargetKey, type LimitTarget } from '../limit-target';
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

/**
 * The consumption a block limit checks on every proxied request, without
 * re-reading the whole period each time: a cached base (period start up to a
 * watermark 15 minutes back) plus a delta read fresh from the database
 * (watermark up to now) through the (tenant_id, timestamp) indexes.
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

  constructor(private readonly rules: NotificationRulesService) {}

  async read(
    tenantId: string,
    target: LimitTarget,
    metric: 'tokens' | 'cost',
    periodStart: string,
    periodEnd: string,
  ): Promise<number> {
    const key = [tenantId, limitTargetKey(target), metric, periodStart].join('|');
    const base = await this.baseFor(key, tenantId, target, metric, periodStart);
    const started = Date.now();
    const delta = await consumptionOf(
      this.rules,
      tenantId,
      target,
      metric,
      base.watermark,
      periodEnd,
    );
    this.logger.debug(`delta ${key} from ${base.watermark}: ${Date.now() - started} ms`);
    return base.sum + delta;
  }

  private baseFor(
    key: string,
    tenantId: string,
    target: LimitTarget,
    metric: 'tokens' | 'cost',
    periodStart: string,
  ): Promise<ConsumptionBase> {
    const cached = this.bases.get(key);
    if (cached) return cached;
    const build = this.buildBase(tenantId, target, metric, periodStart);
    this.bases.set(key, build);
    // A failed base is not kept: the next check builds it again.
    build.catch(() => {
      if (this.bases.get(key) === build) this.bases.delete(key);
    });
    return build;
  }

  private async buildBase(
    tenantId: string,
    target: LimitTarget,
    metric: 'tokens' | 'cost',
    periodStart: string,
  ): Promise<ConsumptionBase> {
    // Both are local `YYYY-MM-DD HH:MM:SS` strings, so the larger string is the later time.
    const lagged = toLocalSqlTimestamp(new Date(Date.now() - CONSUMPTION_BASE_LAG_MS));
    const watermark = lagged > periodStart ? lagged : periodStart;
    if (watermark === periodStart) return { sum: 0, watermark };
    const started = Date.now();
    const sum = await consumptionOf(this.rules, tenantId, target, metric, periodStart, watermark);
    this.logger.debug(
      `base ${limitTargetKey(target)} ${periodStart}..${watermark}: ${Date.now() - started} ms`,
    );
    return { sum, watermark };
  }
}
