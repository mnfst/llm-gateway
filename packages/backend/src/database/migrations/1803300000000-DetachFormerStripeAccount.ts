import { MigrationInterface, QueryRunner } from 'typeorm';
import { isSelfHosted } from '../../common/utils/detect-self-hosted';

/**
 * Moves the database from the former Stripe account (MNFST, Inc.) to the
 * Buddyweb one.
 *
 * It ships with the deploy that points Cloud Run at the Buddyweb Stripe
 * account, and the `manifest-migrate` job runs it right before that deploy
 * swaps the image.
 *
 * Before the deploy, Stripe copied every paying customer to the Buddyweb
 * account, and a copy keeps the customer id. After the deploy,
 * `npm run billing:transfer-subscriptions` creates their subscriptions on the
 * Buddyweb account, and better-auth's webhook records them by finding the user
 * through that same `stripeCustomerId`. So:
 *
 *   1. A user keeps `stripeCustomerId` when they have a paid subscription.
 *      Every other user loses it: their customer was not copied, and an id the
 *      Buddyweb account does not know makes better-auth's `subscriptions.list`
 *      fail with "No such customer", so they could not upgrade.
 *   2. Each paid row with a Stripe subscription id becomes `legacy_grace`
 *      (see `billing/subscription-status.ts`), with its Stripe ids cleared: the
 *      Buddyweb keys cannot reach a subscription of the former account.
 *      `cancelAtPeriodEnd` is left alone, so the Account page shows no
 *      cancellation notice to a subscriber who is not cancelling.
 *      `PlanService` keeps the tenant on Pro until `periodEnd`, and prefers the
 *      Buddyweb subscription as soon as the webhook records it.
 *   3. Every other subscription row loses its Stripe ids.
 *
 * Step 1 runs first because it reads the paid statuses that step 2 rewrites.
 * It also counts `legacy_grace`, so a second run keeps the same users.
 *
 * The SQL is inlined on purpose: a migration must not change when shared
 * constants do. The same statements live in `billing/stripe-account-migration.ts`,
 * whose CLI previews them (`npm run billing:migrate-stripe-account`).
 *
 * Cloud only, like 1802200000000: billing never runs self-hosted. A database
 * without better-auth's Stripe columns (billing never enabled) is skipped. `down()`
 * is a no-op because the cleared ids are gone and belong to an account the
 * service no longer reaches.
 */
export class DetachFormerStripeAccount1803300000000 implements MigrationInterface {
  name = 'DetachFormerStripeAccount1803300000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    if (isSelfHosted()) return;
    const columns: Array<{ table_name: string; column_name: string }> = await queryRunner.query(
      `SELECT table_name, column_name
         FROM information_schema.columns
        WHERE table_schema = current_schema()
          AND ((table_name = 'subscription'
                AND column_name IN ('status', 'stripeCustomerId', 'stripeSubscriptionId', 'stripeScheduleId'))
            OR (table_name = 'user' AND column_name = 'stripeCustomerId'))`,
    );
    const has = (table: string, column: string) =>
      columns.some((c) => c.table_name === table && c.column_name === column);
    const hasSubscriptions = has('subscription', 'stripeSubscriptionId');

    if (has('user', 'stripeCustomerId')) {
      const keepPaying = hasSubscriptions
        ? `
            AND NOT EXISTS (
                  SELECT 1 FROM "subscription" s
                   WHERE s."referenceId" = u."id"
                     AND s."status" IN ('active', 'trialing', 'past_due', 'legacy_grace'))`
        : '';
      await queryRunner.query(
        `UPDATE "user" u
            SET "stripeCustomerId" = NULL
          WHERE u."stripeCustomerId" IS NOT NULL${keepPaying}`,
      );
    }
    if (hasSubscriptions) {
      const clearSchedule = has('subscription', 'stripeScheduleId')
        ? ',\n              "stripeScheduleId" = NULL'
        : '';
      await queryRunner.query(
        `UPDATE "subscription"
            SET "status" = 'legacy_grace',
                "stripeCustomerId" = NULL,
                "stripeSubscriptionId" = NULL${clearSchedule}
          WHERE "status" IN ('active', 'trialing', 'past_due')
            AND "stripeSubscriptionId" IS NOT NULL`,
      );
      await queryRunner.query(
        `UPDATE "subscription"
            SET "stripeCustomerId" = NULL,
                "stripeSubscriptionId" = NULL${clearSchedule}
          WHERE "stripeCustomerId" IS NOT NULL OR "stripeSubscriptionId" IS NOT NULL`,
      );
    }
  }

  public async down(): Promise<void> {
    // Irreversible: the former account's ids are not kept anywhere.
  }
}
