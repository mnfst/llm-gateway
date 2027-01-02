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
 */

/** A connection whose last failed refresh is more recent than its credential. */
const BROKEN = 'tp.credentials_failed_at IS NOT NULL AND tp.credentials_failed_at > tp.updated_at';

export interface BrokenSubscription {
  id: string;
  provider: string;
  label: string;
  /** ISO-8601, when the sign-in first failed to refresh. */
  failed_at: string;
}

/**
 * Stamp a connection whose sign-in could not be refreshed. Keeps the first
 * failure of a streak, so a connection that fails on every request is written
 * once, not once per request.
 */
export async function markSubscriptionFailed(
  repo: Repository<TenantProvider>,
  tenantId: string,
  tenantProviderId: string,
  now: Date = new Date(),
): Promise<void> {
  await repo
    .createQueryBuilder()
    .update(TenantProvider)
    .set({ credentials_failed_at: now.toISOString() })
    .where('id = :id AND tenant_id = :tenantId', { id: tenantProviderId, tenantId })
    .andWhere(`auth_type = 'subscription'`)
    .andWhere('(credentials_failed_at IS NULL OR credentials_failed_at <= updated_at)')
    .execute();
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
