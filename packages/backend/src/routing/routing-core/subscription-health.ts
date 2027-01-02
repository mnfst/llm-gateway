import type { Repository } from 'typeorm';
import { TenantProvider } from '../../entities/tenant-provider.entity';

/**
 * Which subscription connections have a sign-in that stopped working.
 *
 * A subscription stores OAuth tokens, and the gateway refreshes them when a
 * request needs it. When the provider refuses the refresh, every request
 * through that connection fails (M102) until someone signs in again, and
 * nothing in the dashboard said so. The proxy stamps the connection at that
 * moment, and the notification bell lists the stamped connections.
 *
 * The stamp is compared with `updated_at`, which every credential write moves
 * forward (a refresh that works, a new sign-in), so nothing has to clear it.
 * Other writes move it too (a rename, a new priority): the notice then goes
 * until the next failed request, which is the safe side to err on.
 *
 * Both columns are written by the gateway as UTC ISO strings, never by the
 * database clock, so the comparison does not depend on the session time zone.
 */

/** A connection whose last failed refresh is more recent than its credential. */
const BROKEN = 'tp.credentials_failed_at IS NOT NULL AND tp.credentials_failed_at > tp.updated_at';

export interface BrokenSubscription {
  id: string;
  provider: string;
  label: string;
  /** ISO-8601, when the refresh attempt that first failed started. */
  failed_at: string;
}

/** How long a connection that was just stamped is left alone. */
export const FAILED_STAMP_WINDOW_MS = 60_000;
const MAX_TRACKED_CONNECTIONS = 1000;

/**
 * Remembers which connections were stamped a moment ago. A dead sign-in fails
 * every request, and the stamp only changes on the first one: this keeps the
 * others from each asking the database.
 */
export class FailedStampThrottle {
  private readonly lastTry = new Map<string, number>();

  /** True when the connection was not tried within the window; counts as a try. */
  shouldTry(tenantProviderId: string, now: number = Date.now()): boolean {
    const last = this.lastTry.get(tenantProviderId);
    if (last !== undefined && now - last < FAILED_STAMP_WINDOW_MS) return false;
    this.lastTry.delete(tenantProviderId);
    this.lastTry.set(tenantProviderId, now);
    if (this.lastTry.size > MAX_TRACKED_CONNECTIONS) {
      this.lastTry.delete(this.lastTry.keys().next().value as string);
    }
    return true;
  }
}

/**
 * Stamp a connection whose sign-in could not be refreshed, and say whether the
 * stamp was written. `failedAt` is when the refresh attempt started, not when
 * it failed: a credential written in between (another request refreshed it,
 * someone signed in) is then more recent than the stamp, and the connection is
 * left alone. Keeps the first failure of a streak.
 */
export async function markSubscriptionFailed(
  repo: Repository<TenantProvider>,
  tenantId: string,
  tenantProviderId: string,
  failedAt: Date,
): Promise<boolean> {
  const at = failedAt.toISOString();
  const result = await repo
    .createQueryBuilder()
    .update(TenantProvider)
    .set({ credentials_failed_at: at })
    .where('id = :id AND tenant_id = :tenantId', { id: tenantProviderId, tenantId })
    .andWhere(`auth_type = 'subscription'`)
    .andWhere('updated_at < :at', { at })
    .andWhere('(credentials_failed_at IS NULL OR credentials_failed_at <= updated_at)')
    .execute();
  return (result.affected ?? 0) > 0;
}

/** The tenant's active subscription connections that need a new sign-in, oldest failure first. */
export async function listBrokenSubscriptions(
  repo: Repository<TenantProvider>,
  tenantId: string,
): Promise<BrokenSubscription[]> {
  const rows = await repo
    .createQueryBuilder('tp')
    .select(['tp.id', 'tp.provider', 'tp.label', 'tp.credentials_failed_at'])
    .where('tp.tenant_id = :tenantId', { tenantId })
    .andWhere('tp.is_active = true')
    .andWhere(`tp.auth_type = 'subscription'`)
    .andWhere(BROKEN)
    .orderBy('tp.credentials_failed_at', 'ASC')
    .addOrderBy('tp.id', 'ASC')
    .getMany();
  return rows.map((row) => ({
    id: row.id,
    provider: row.provider,
    label: row.label,
    failed_at: new Date(row.credentials_failed_at as string).toISOString(),
  }));
}
