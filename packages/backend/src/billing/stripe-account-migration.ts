import { LEGACY_GRACE_STATUS, PAID_SUBSCRIPTION_STATUS_SQL_LIST } from './subscription-status';

/**
 * Preview of the switch from the former Stripe account (MNFST, Inc.) to the
 * Buddyweb one. The TypeORM migration 1803300000000 writes the changes during
 * the deploy that switches the keys; this module and its CLI
 * (`stripe-account-migration.cli.ts`) only read, so the owner can check them
 * against the customers copied to the Buddyweb account before merging.
 *
 * The migration:
 *   - keeps `user.stripeCustomerId` for each user with a paid subscription.
 *     Stripe copied those customers to the Buddyweb account under the same
 *     id, and better-auth's webhook finds the user through it when
 *     `billing:transfer-subscriptions` creates the new subscription.
 *   - clears `user.stripeCustomerId` for every other user, so their next
 *     upgrade creates a customer on the Buddyweb account.
 *   - turns each paid subscription into `legacy_grace` with its Stripe ids
 *     cleared. `PlanService` keeps the tenant on Pro until `periodEnd`.
 *   - clears the Stripe ids of every other subscription row.
 *
 * There is no apply here on purpose: run after the new subscriptions exist,
 * these statements would detach them too.
 */

export interface SqlRunner {
  query<T = unknown>(sql: string, params?: unknown[]): Promise<T>;
}

export interface PaidSubscriptionRow {
  id: string;
  referenceId: string;
  email: string | null;
  stripeCustomerId: string | null;
  status: string;
  plan: string;
  periodEnd: Date | string | null;
}

export interface StripeAccountMigrationPlan {
  paidSubscriptions: PaidSubscriptionRow[];
  otherSubscriptionRows: number;
  usersToClear: number;
}

const PAID_WITH_STRIPE_ID = `"status" IN (${PAID_SUBSCRIPTION_STATUS_SQL_LIST}) AND "stripeSubscriptionId" IS NOT NULL`;
const HAS_STRIPE_ID = `("stripeCustomerId" IS NOT NULL OR "stripeSubscriptionId" IS NOT NULL)`;

/** Statuses whose owner keeps `stripeCustomerId`. */
const KEEP_CUSTOMER_STATUS_SQL_LIST = `${PAID_SUBSCRIPTION_STATUS_SQL_LIST}, '${LEGACY_GRACE_STATUS}'`;

const SELECT_PAID = `SELECT s."id", s."referenceId", u."email", u."stripeCustomerId", s."status", s."plan", s."periodEnd"
   FROM "subscription" s
   LEFT JOIN "user" u ON u."id" = s."referenceId"
  WHERE s."status" IN (${PAID_SUBSCRIPTION_STATUS_SQL_LIST}) AND s."stripeSubscriptionId" IS NOT NULL
  ORDER BY s."periodEnd" ASC NULLS FIRST`;

const COUNT_OTHER = `SELECT COUNT(*)::int AS "n" FROM "subscription"
  WHERE ${HAS_STRIPE_ID} AND NOT (${PAID_WITH_STRIPE_ID})`;

const COUNT_USERS_TO_CLEAR = `SELECT COUNT(*)::int AS "n" FROM "user" u
  WHERE u."stripeCustomerId" IS NOT NULL
    AND NOT EXISTS (
          SELECT 1 FROM "subscription" s
           WHERE s."referenceId" = u."id" AND s."status" IN (${KEEP_CUSTOMER_STATUS_SQL_LIST}))`;

export async function planStripeAccountMigration(
  db: SqlRunner,
): Promise<StripeAccountMigrationPlan> {
  const paidSubscriptions = await db.query<PaidSubscriptionRow[]>(SELECT_PAID);
  const [other] = await db.query<Array<{ n: number }>>(COUNT_OTHER);
  const [users] = await db.query<Array<{ n: number }>>(COUNT_USERS_TO_CLEAR);
  return {
    paidSubscriptions,
    otherSubscriptionRows: Number(other?.n ?? 0),
    usersToClear: Number(users?.n ?? 0),
  };
}

function formatDate(value: Date | string | null): string {
  if (value == null) return 'no period end (loses Pro immediately)';
  const date = value instanceof Date ? value : new Date(value);
  return Number.isNaN(date.getTime()) ? String(value) : date.toISOString().slice(0, 10);
}

export function describeStripeAccountMigration(
  plan: StripeAccountMigrationPlan,
  now: Date = new Date(),
): string[] {
  const lines = [
    `Paid subscriptions (status -> ${LEGACY_GRACE_STATUS}, Pro until period end, customer id kept): ${plan.paidSubscriptions.length}`,
  ];
  for (const row of plan.paidSubscriptions) {
    const end = row.periodEnd == null ? null : new Date(row.periodEnd);
    const expired = end != null && end.getTime() <= now.getTime() ? ' [period already over]' : '';
    const customer = row.stripeCustomerId ?? 'NO CUSTOMER ID';
    lines.push(
      `  - ${row.email ?? row.referenceId} ${customer} (${row.plan}, ${row.status}): Pro until ${formatDate(row.periodEnd)}${expired}`,
    );
  }
  lines.push(`Other subscription rows with Stripe ids to clear: ${plan.otherSubscriptionRows}`);
  lines.push(
    `Users without a paid subscription whose customer id is cleared: ${plan.usersToClear}`,
  );
  return lines;
}
