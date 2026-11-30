import {
  describeStripeAccountMigration,
  planStripeAccountMigration,
  type SqlRunner,
} from './stripe-account-migration';

describe('stripe-account-migration', () => {
  it('plans from the paid rows, the other rows and the users to clear', async () => {
    const paid = [
      {
        id: 's1',
        referenceId: 'u1',
        email: 'a@example.com',
        stripeCustomerId: 'cus_a',
        status: 'active',
        plan: 'pro',
        periodEnd: '2026-12-15T00:00:00.000Z',
      },
    ];
    const query = jest
      .fn()
      .mockResolvedValueOnce(paid)
      .mockResolvedValueOnce([{ n: '3' }])
      .mockResolvedValueOnce([{ n: 7 }]);

    const plan = await planStripeAccountMigration({ query } as SqlRunner);

    expect(plan).toEqual({ paidSubscriptions: paid, otherSubscriptionRows: 3, usersToClear: 7 });
    expect(query.mock.calls[0][0]).toContain(`s."status" IN ('active', 'trialing', 'past_due')`);
    expect(query.mock.calls[0][0]).toContain('s."stripeSubscriptionId" IS NOT NULL');
    expect(query.mock.calls[0][0]).toContain('u."stripeCustomerId"');
    expect(query.mock.calls[1][0]).toContain('NOT (');
    expect(query.mock.calls[2][0]).toContain('FROM "user" u');
    expect(query.mock.calls[2][0]).toContain(
      `s."status" IN ('active', 'trialing', 'past_due', 'legacy_grace')`,
    );
  });

  it('counts zero when a count query returns no row', async () => {
    const query = jest
      .fn()
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([]);
    const plan = await planStripeAccountMigration({ query } as SqlRunner);
    expect(plan).toEqual({ paidSubscriptions: [], otherSubscriptionRows: 0, usersToClear: 0 });
  });

  it('describes each paid subscription with its customer id and access end date', () => {
    const lines = describeStripeAccountMigration(
      {
        paidSubscriptions: [
          {
            id: 's1',
            referenceId: 'u1',
            email: 'a@example.com',
            stripeCustomerId: 'cus_a',
            status: 'active',
            plan: 'pro',
            periodEnd: new Date('2026-12-15T00:00:00Z'),
          },
          {
            id: 's2',
            referenceId: 'u2',
            email: null,
            stripeCustomerId: null,
            status: 'past_due',
            plan: 'pro',
            periodEnd: '2026-11-20T00:00:00Z',
          },
          {
            id: 's3',
            referenceId: 'u3',
            email: 'c@example.com',
            stripeCustomerId: 'cus_c',
            status: 'active',
            plan: 'pro',
            periodEnd: null,
          },
          {
            id: 's4',
            referenceId: 'u4',
            email: 'd@example.com',
            stripeCustomerId: 'cus_d',
            status: 'active',
            plan: 'pro',
            periodEnd: 'not a date',
          },
        ],
        otherSubscriptionRows: 2,
        usersToClear: 9,
      },
      new Date('2026-11-30T00:00:00Z'),
    );

    expect(lines).toEqual([
      'Paid subscriptions (status -> legacy_grace, Pro until period end, customer id kept): 4',
      '  - a@example.com cus_a (pro, active): Pro until 2026-12-15',
      '  - u2 NO CUSTOMER ID (pro, past_due): Pro until 2026-11-20 [period already over]',
      '  - c@example.com cus_c (pro, active): Pro until no period end (loses Pro immediately)',
      '  - d@example.com cus_d (pro, active): Pro until not a date',
      'Other subscription rows with Stripe ids to clear: 2',
      'Users without a paid subscription whose customer id is cleared: 9',
    ]);
  });

  it('uses the current time by default', () => {
    expect(
      describeStripeAccountMigration({
        paidSubscriptions: [],
        otherSubscriptionRows: 0,
        usersToClear: 0,
      })[0],
    ).toContain(': 0');
  });
});
