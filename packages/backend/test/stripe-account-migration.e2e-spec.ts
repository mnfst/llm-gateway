import { INestApplication } from '@nestjs/common';
import { DataSource, QueryRunner } from 'typeorm';
import { createTestApp } from './helpers';
import {
  planStripeAccountMigration,
  type SqlRunner,
} from '../src/billing/stripe-account-migration';
import { DetachFormerStripeAccount1803300000000 } from '../src/database/migrations/1803300000000-DetachFormerStripeAccount';

/**
 * Runs the one-time Stripe account migration against real PostgreSQL, inside a
 * transaction that is rolled back, so the global UPDATEs never touch the rows
 * other suites rely on.
 */

async function migrate(): Promise<void> {
  const prev = process.env['MANIFEST_MODE'];
  process.env['MANIFEST_MODE'] = 'cloud';
  try {
    await new DetachFormerStripeAccount1803300000000().up(qr);
  } finally {
    if (prev === undefined) delete process.env['MANIFEST_MODE'];
    else process.env['MANIFEST_MODE'] = prev;
  }
}

let app: INestApplication;
let ds: DataSource;
let qr: QueryRunner;

function runner(): SqlRunner {
  return { query: <T>(sql: string, params?: unknown[]) => qr.query(sql, params) as Promise<T> };
}

beforeAll(async () => {
  app = await createTestApp();
  ds = app.get(DataSource);
});

afterAll(async () => {
  if (app) await app.close();
});

beforeEach(async () => {
  qr = ds.createQueryRunner();
  await qr.connect();
  await qr.startTransaction();
  await qr.query(`CREATE TABLE IF NOT EXISTS "subscription" (
    "id" text PRIMARY KEY,
    "plan" text NOT NULL,
    "referenceId" text NOT NULL,
    "stripeCustomerId" text,
    "stripeSubscriptionId" text,
    "status" text NOT NULL,
    "periodStart" timestamptz,
    "periodEnd" timestamptz,
    "cancelAtPeriodEnd" boolean DEFAULT false
  )`);
  await qr.query(`ALTER TABLE "subscription" ADD COLUMN IF NOT EXISTS "stripeScheduleId" text`);
  await qr.query(`CREATE TABLE IF NOT EXISTS "user" ("id" text PRIMARY KEY, "email" text)`);
  await qr.query(`ALTER TABLE "user" ADD COLUMN IF NOT EXISTS "stripeCustomerId" text`);
  await qr.query(`DELETE FROM "subscription"`);
  await qr.query(`UPDATE "user" SET "stripeCustomerId" = NULL`);
  await qr.query(
    `INSERT INTO "user" ("id", "email", "stripeCustomerId") VALUES
       ('mig-u1', 'paid@example.com', 'cus_old1'),
       ('mig-u2', 'free@example.com', 'cus_old2')
     ON CONFLICT ("id") DO UPDATE SET "stripeCustomerId" = EXCLUDED."stripeCustomerId"`,
  );
  await qr.query(
    `INSERT INTO "subscription"
       ("id", "plan", "referenceId", "stripeCustomerId", "stripeSubscriptionId", "status", "periodEnd", "cancelAtPeriodEnd", "stripeScheduleId")
     VALUES
       ('mig-s1', 'pro', 'mig-u1', 'cus_old1', 'sub_old1', 'active', '2099-01-15T00:00:00Z', false, 'sub_sched_1'),
       ('mig-s2', 'pro', 'mig-u2', 'cus_old2', 'sub_old2', 'canceled', '2026-10-01T00:00:00Z', false, NULL),
       ('mig-s3', 'pro', 'mig-u2', 'cus_old2', NULL, 'incomplete', NULL, false, NULL)`,
  );
});

afterEach(async () => {
  await qr.rollbackTransaction();
  await qr.release();
});

describe('Stripe account migration (PostgreSQL)', () => {
  it('previews the paid row with its customer id, the other rows and the users to clear', async () => {
    const plan = await planStripeAccountMigration(runner());
    expect(plan.paidSubscriptions.map((row) => [row.id, row.email, row.stripeCustomerId])).toEqual([
      ['mig-s1', 'paid@example.com', 'cus_old1'],
    ]);
    expect(plan.otherSubscriptionRows).toBe(2);
    expect(plan.usersToClear).toBeGreaterThanOrEqual(1);
  });

  it('keeps the paying customer id, detaches paid rows and clears every other Stripe id', async () => {
    await migrate();

    const rows = await qr.query(
      `SELECT "id", "status", "stripeCustomerId", "stripeSubscriptionId", "stripeScheduleId",
              "cancelAtPeriodEnd", "periodEnd"
         FROM "subscription" ORDER BY "id"`,
    );
    expect(rows).toEqual([
      expect.objectContaining({
        id: 'mig-s1',
        status: 'legacy_grace',
        cancelAtPeriodEnd: false,
        stripeCustomerId: null,
        stripeSubscriptionId: null,
        stripeScheduleId: null,
        periodEnd: new Date('2099-01-15T00:00:00Z'),
      }),
      expect.objectContaining({
        id: 'mig-s2',
        status: 'canceled',
        stripeCustomerId: null,
        stripeSubscriptionId: null,
      }),
      expect.objectContaining({ id: 'mig-s3', status: 'incomplete', stripeCustomerId: null }),
    ]);

    const users = await qr.query(
      `SELECT "id", "stripeCustomerId" FROM "user" WHERE "id" IN ('mig-u1', 'mig-u2') ORDER BY "id"`,
    );
    expect(users).toEqual([
      { id: 'mig-u1', stripeCustomerId: 'cus_old1' },
      { id: 'mig-u2', stripeCustomerId: null },
    ]);

    expect(await planStripeAccountMigration(runner())).toEqual({
      paidSubscriptions: [],
      otherSubscriptionRows: 0,
      usersToClear: 0,
    });
  });

  it('keeps the same customer ids when it runs a second time', async () => {
    await migrate();
    await migrate();
    const [user] = await qr.query(`SELECT "stripeCustomerId" FROM "user" WHERE "id" = 'mig-u1'`);
    expect(user.stripeCustomerId).toBe('cus_old1');
    const [row] = await qr.query(`SELECT "status" FROM "subscription" WHERE "id" = 'mig-s1'`);
    expect(row.status).toBe('legacy_grace');
  });
});
