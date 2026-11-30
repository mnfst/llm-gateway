import { isSelfHosted } from '../../common/utils/detect-self-hosted';
import { DetachFormerStripeAccount1803300000000 } from './1803300000000-DetachFormerStripeAccount';

jest.mock('../../common/utils/detect-self-hosted', () => ({ isSelfHosted: jest.fn() }));

const ALL_COLUMNS = [
  { table_name: 'subscription', column_name: 'status' },
  { table_name: 'subscription', column_name: 'stripeCustomerId' },
  { table_name: 'subscription', column_name: 'stripeSubscriptionId' },
  { table_name: 'subscription', column_name: 'stripeScheduleId' },
  { table_name: 'user', column_name: 'stripeCustomerId' },
];

async function run(columns: Array<{ table_name: string; column_name: string }>): Promise<string[]> {
  const query = jest.fn(async (sql: string) =>
    sql.includes('information_schema.columns') ? columns : [],
  );
  await new DetachFormerStripeAccount1803300000000().up({ query } as never);
  return query.mock.calls
    .map(([sql]) => String(sql).replace(/\s+/g, ' ').trim())
    .filter((sql) => !sql.includes('information_schema'));
}

describe('DetachFormerStripeAccount1803300000000', () => {
  beforeEach(() => jest.mocked(isSelfHosted).mockReturnValue(false));

  it('clears the users without a paid subscription, then detaches paid rows, then the other ids', async () => {
    const statements = await run(ALL_COLUMNS);
    expect(statements).toHaveLength(3);
    expect(statements[0]).toBe(
      'UPDATE "user" u SET "stripeCustomerId" = NULL WHERE u."stripeCustomerId" IS NOT NULL ' +
        'AND NOT EXISTS ( SELECT 1 FROM "subscription" s WHERE s."referenceId" = u."id" ' +
        `AND s."status" IN ('active', 'trialing', 'past_due', 'legacy_grace'))`,
    );
    expect(statements[1]).toContain(`SET "status" = 'legacy_grace', "stripeCustomerId" = NULL`);
    expect(statements[1]).not.toContain('cancelAtPeriodEnd');
    expect(statements[1]).toContain(
      `"stripeScheduleId" = NULL WHERE "status" IN ('active', 'trialing', 'past_due') AND "stripeSubscriptionId" IS NOT NULL`,
    );
    expect(statements[1]).not.toContain('"periodEnd"');
    expect(statements[2]).toContain(
      'WHERE "stripeCustomerId" IS NOT NULL OR "stripeSubscriptionId" IS NOT NULL',
    );
  });

  it('leaves stripeScheduleId alone on a schema that predates it', async () => {
    const statements = await run(ALL_COLUMNS.filter((c) => c.column_name !== 'stripeScheduleId'));
    expect(statements).toHaveLength(3);
    expect(statements.join(' ')).not.toContain('stripeScheduleId');
  });

  it('clears every user when the subscription table has no Stripe columns', async () => {
    const statements = await run(ALL_COLUMNS.filter((c) => c.table_name === 'user'));
    expect(statements).toEqual([
      'UPDATE "user" u SET "stripeCustomerId" = NULL WHERE u."stripeCustomerId" IS NOT NULL',
    ]);
  });

  it('skips a database where billing was never enabled', async () => {
    expect(await run([])).toEqual([]);
  });

  it('does nothing on a self-hosted install', async () => {
    jest.mocked(isSelfHosted).mockReturnValue(true);
    const query = jest.fn();
    await new DetachFormerStripeAccount1803300000000().up({ query } as never);
    expect(query).not.toHaveBeenCalled();
  });

  it('cannot be reverted', async () => {
    await expect(new DetachFormerStripeAccount1803300000000().down()).resolves.toBeUndefined();
  });
});
