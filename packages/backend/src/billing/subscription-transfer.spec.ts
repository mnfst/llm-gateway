import {
  ACCOUNT_TRANSFER_METADATA_KEY,
  applySubscriptionTransfer,
  describeSubscriptionTransfer,
  exportDateToUnix,
  isAccountTransferSubscription,
  parseCsv,
  parseSubscriptionExport,
  planSubscriptionTransfer,
  type ExportedSubscription,
  type TransferStripe,
} from './subscription-transfer';

const NOW = Date.parse('2026-11-30T21:00:00Z');

const HEADER =
  'id,Customer ID,Customer Description,Customer Email,Plan,Product,Status,Amount,Currency,Interval,' +
  'Current Period End (UTC),Cancel At Period End';

function row(overrides: Partial<ExportedSubscription> = {}): ExportedSubscription {
  return {
    id: 'sub_old1',
    customerId: 'cus_1',
    email: 'a@example.com',
    status: 'active',
    amount: '19.00',
    currency: 'usd',
    interval: 'month',
    periodEnd: '2026-12-05 08:56',
    cancelAtPeriodEnd: false,
    ...overrides,
  };
}

function fakeStripe(
  options: {
    price?: { unit_amount: number | null; currency: string; interval?: string };
    customers?: Record<string, object>;
    subscriptions?: Record<string, Array<{ id: string; status: string }>>;
    methods?: Record<string, Array<{ id: string; type: string; created: number }>>;
  } = {},
) {
  const price = options.price ?? { unit_amount: 1900, currency: 'usd', interval: 'month' };
  const stripe = {
    accounts: {
      retrieveCurrent: jest.fn().mockResolvedValue({
        id: 'acct_buddyweb',
        settings: { dashboard: { display_name: 'Buddyweb' } },
      }),
    },
    prices: {
      retrieve: jest.fn().mockResolvedValue({
        id: 'price_pro',
        unit_amount: price.unit_amount,
        currency: price.currency,
        recurring: price.interval ? { interval: price.interval } : null,
      }),
    },
    customers: {
      retrieve: jest.fn(
        async (id: string) =>
          options.customers?.[id] ?? {
            id,
            invoice_settings: { default_payment_method: 'pm_default' },
            default_source: null,
          },
      ),
      listPaymentMethods: jest.fn(async (customer: string) => ({
        data: options.methods?.[customer] ?? [],
      })),
    },
    subscriptions: {
      list: jest.fn(async ({ customer }: { customer: string }) => ({
        data: options.subscriptions?.[customer] ?? [],
      })),
      create: jest.fn(async (params: { customer: string }) => ({
        id: `sub_new_${params.customer}`,
        status: 'trialing',
        trial_end: 0,
      })),
    },
  };
  return stripe as typeof stripe & TransferStripe;
}

describe('isAccountTransferSubscription', () => {
  it('recognises the metadata this module sets', () => {
    expect(
      isAccountTransferSubscription({ metadata: { [ACCOUNT_TRANSFER_METADATA_KEY]: 'x' } }),
    ).toBe(true);
    expect(isAccountTransferSubscription({ metadata: {} })).toBe(false);
    expect(isAccountTransferSubscription(null)).toBe(false);
    expect(isAccountTransferSubscription(undefined)).toBe(false);
  });
});

describe('parseCsv', () => {
  it('reads quoted cells, escaped quotes and both line endings', () => {
    expect(parseCsv('a,"b,c","d ""e"""\r\n1,2,3\nx,,z')).toEqual([
      ['a', 'b,c', 'd "e"'],
      ['1', '2', '3'],
      ['x', '', 'z'],
    ]);
  });

  it('ends without a trailing row when the text ends with a newline', () => {
    expect(parseCsv('a,b\n')).toEqual([['a', 'b']]);
    expect(parseCsv('')).toEqual([]);
  });
});

describe('parseSubscriptionExport', () => {
  it('maps the Dashboard columns and skips blank lines', () => {
    const text =
      `﻿${HEADER}\n` +
      'sub_1,cus_1,,a@example.com,price_x,Pro,active,19.00,USD,month,2026-12-05 08:56,false\n' +
      ',,,,,,,,,,,\n' +
      'sub_2,cus_2,"has, comma",b@example.com,price_x,Pro,canceled,19.00,usd,month,2026-12-10 02:37,true\n';
    expect(parseSubscriptionExport(text)).toEqual([
      row({ id: 'sub_1', customerId: 'cus_1' }),
      row({
        id: 'sub_2',
        customerId: 'cus_2',
        email: 'b@example.com',
        status: 'canceled',
        periodEnd: '2026-12-10 02:37',
        cancelAtPeriodEnd: true,
      }),
    ]);
  });

  it('rejects an empty export and one with a missing column', () => {
    expect(() => parseSubscriptionExport('')).toThrow('The export is empty');
    expect(() => parseSubscriptionExport('id,Customer ID\n')).toThrow(
      'The export has no "Customer Email" column',
    );
  });
});

describe('exportDateToUnix', () => {
  it('reads the export date as UTC', () => {
    expect(exportDateToUnix('2026-12-05 08:56')).toBe(Date.parse('2026-12-05T08:56:00Z') / 1000);
    expect(exportDateToUnix('2026-12-05T08:56:30')).toBe(Date.parse('2026-12-05T08:56:30Z') / 1000);
    expect(() => exportDateToUnix('soon')).toThrow('Unreadable period end "soon"');
  });
});

describe('planSubscriptionTransfer', () => {
  it('creates each active subscription on the same customer, price and renewal date, without tax', async () => {
    const stripe = fakeStripe();
    const plan = await planSubscriptionTransfer(stripe, [row()], 'price_pro', NOW);

    expect(plan.accountId).toBe('acct_buddyweb');
    expect(plan.accountName).toBe('Buddyweb');
    expect(plan.price).toBe('19.00 usd per month');
    expect(plan.decisions).toEqual([
      {
        action: 'create',
        row: row(),
        payment: 'customer default',
        params: {
          customer: 'cus_1',
          items: [{ price: 'price_pro' }],
          trial_end: Date.parse('2026-12-05T08:56:00Z') / 1000,
          automatic_tax: { enabled: false },
          off_session: true,
          metadata: {
            [ACCOUNT_TRANSFER_METADATA_KEY]: 'mnfst-inc-to-buddyweb',
            former_subscription_id: 'sub_old1',
          },
        },
      },
    ]);
    expect(stripe.subscriptions.create).not.toHaveBeenCalled();
  });

  it('refuses to plan anything when the Buddyweb price differs from what subscribers pay', async () => {
    for (const price of [
      { unit_amount: 2000, currency: 'usd', interval: 'month' },
      { unit_amount: 1900, currency: 'eur', interval: 'month' },
      { unit_amount: 1900, currency: 'usd', interval: 'year' },
      { unit_amount: null, currency: 'usd' },
    ]) {
      await expect(
        planSubscriptionTransfer(fakeStripe({ price }), [row()], 'price_pro', NOW),
      ).rejects.toThrow(/a@example.com pays 19.00 usd per month, but the Buddyweb price price_pro/);
    }
  });

  it('ignores the price of rows it does not transfer', async () => {
    const plan = await planSubscriptionTransfer(
      fakeStripe(),
      [row({ status: 'canceled', amount: '5.00' })],
      'price_pro',
      NOW,
    );
    expect(plan.decisions[0]).toMatchObject({ action: 'skip', reason: 'status is canceled' });
  });

  it('skips cancelled, imminent, deleted and already moved subscriptions', async () => {
    const stripe = fakeStripe({
      customers: { cus_del: { id: 'cus_del', deleted: true } },
      subscriptions: {
        cus_moved: [
          { id: 'sub_gone', status: 'canceled' },
          { id: 'sub_live', status: 'trialing' },
        ],
        cus_ok: [{ id: 'sub_expired', status: 'incomplete_expired' }],
      },
    });
    const plan = await planSubscriptionTransfer(
      stripe,
      [
        row({ customerId: 'cus_cancel', cancelAtPeriodEnd: true }),
        row({ customerId: 'cus_soon', periodEnd: '2026-11-30 21:30' }),
        row({ customerId: 'cus_del' }),
        row({ customerId: 'cus_moved' }),
        row({ customerId: 'cus_ok', status: 'trialing' }),
      ],
      'price_pro',
      NOW,
    );

    expect(plan.decisions.map((d) => (d.action === 'skip' ? d.reason : 'create'))).toEqual([
      'the subscriber cancelled at period end',
      'it renews on 2026-11-30 21:30 UTC, too soon to move without a charge on the former account',
      'the customer is deleted on the Buddyweb account',
      'already has sub_live (trialing)',
      'create',
    ]);
  });

  it('uses the newest card when the customer has no default, and skips otherwise', async () => {
    const noDefault = (id: string) => ({
      id,
      invoice_settings: { default_payment_method: null },
      default_source: null,
    });
    const stripe = fakeStripe({
      customers: {
        cus_one: noDefault('cus_one'),
        cus_none: noDefault('cus_none'),
        cus_two: noDefault('cus_two'),
        cus_link: noDefault('cus_link'),
        cus_src: { id: 'cus_src', invoice_settings: null, default_source: 'card_1' },
      },
      methods: {
        cus_one: [{ id: 'pm_only', type: 'card', created: 1 }],
        cus_two: [
          { id: 'pm_old', type: 'card', created: 1 },
          { id: 'pm_link', type: 'link', created: 9 },
          { id: 'pm_new', type: 'card', created: 5 },
        ],
        cus_link: [{ id: 'pm_l', type: 'link', created: 1 }],
      },
    });
    const plan = await planSubscriptionTransfer(
      stripe,
      ['cus_one', 'cus_none', 'cus_two', 'cus_link', 'cus_src'].map((customerId) =>
        row({ customerId }),
      ),
      'price_pro',
      NOW,
    );

    const [one, none, two, link, src] = plan.decisions;
    expect(one).toMatchObject({
      action: 'create',
      payment: 'card pm_only',
      params: { default_payment_method: 'pm_only' },
    });
    expect(none).toMatchObject({
      reason: 'the customer has no payment method on the Buddyweb account',
    });
    expect(two).toMatchObject({
      action: 'create',
      payment: 'newest of 2 cards, pm_new',
      params: { default_payment_method: 'pm_new' },
    });
    expect(link).toMatchObject({ reason: 'no card on the Buddyweb account, only: link pm_l' });
    expect(src).toMatchObject({ action: 'create', payment: 'customer default' });
    expect(src.action === 'create' && src.params.default_payment_method).toBeUndefined();
    expect(stripe.customers.listPaymentMethods).toHaveBeenCalledWith('cus_one', { limit: 20 });
  });

  it('charges the newest Link payment method only when allowed', async () => {
    const stripe = fakeStripe({
      customers: {
        cus_link: { id: 'cus_link', invoice_settings: null, default_source: null },
      },
      methods: {
        cus_link: [
          { id: 'pm_link_old', type: 'link', created: 1 },
          { id: 'pm_link_new', type: 'link', created: 2 },
        ],
      },
    });
    const rows = [row({ customerId: 'cus_link' })];
    const refused = await planSubscriptionTransfer(stripe, rows, 'price_pro', NOW);
    expect(refused.decisions[0]).toMatchObject({ action: 'skip' });
    const allowed = await planSubscriptionTransfer(stripe, rows, 'price_pro', NOW, {
      allowLink: true,
    });
    expect(allowed.decisions[0]).toMatchObject({
      action: 'create',
      payment: 'link pm_link_new',
      params: { default_payment_method: 'pm_link_new' },
    });
  });

  it('reports an account without a display name and uses the current time by default', async () => {
    const stripe = fakeStripe();
    stripe.accounts.retrieveCurrent.mockResolvedValueOnce({ id: 'acct_x', settings: null });
    const plan = await planSubscriptionTransfer(
      stripe,
      [row({ periodEnd: '2999-01-01 00:00' })],
      'p',
    );
    expect(plan.accountName).toBeNull();
    expect(plan.decisions[0].action).toBe('create');
  });
});

describe('describeSubscriptionTransfer', () => {
  it('lists each decision and the totals', () => {
    expect(
      describeSubscriptionTransfer({
        accountId: 'acct_buddyweb',
        accountName: null,
        price: '19.00 usd per month',
        decisions: [
          { action: 'create', row: row(), params: { customer: 'cus_1' } },
          { action: 'skip', row: row({ customerId: 'cus_2' }), reason: 'status is canceled' },
          {
            action: 'create',
            row: row({ customerId: 'cus_3' }),
            params: { customer: 'cus_3' },
            payment: 'card pm_1',
          },
        ],
      }),
    ).toEqual([
      'Buddyweb account: acct_buddyweb (no display name)',
      'Pro price: 19.00 usd per month, no tax added',
      '  CREATE a@example.com cus_1: first charge on 2026-12-05 08:56 UTC (was sub_old1), pays with customer default',
      '  SKIP   a@example.com cus_2: status is canceled',
      '  CREATE a@example.com cus_3: first charge on 2026-12-05 08:56 UTC (was sub_old1), pays with card pm_1',
      '2 to create, 1 skipped',
    ]);
  });
});

describe('applySubscriptionTransfer', () => {
  it('creates the planned subscriptions with an idempotency key and reports failures', async () => {
    const stripe = fakeStripe();
    stripe.subscriptions.create
      .mockResolvedValueOnce({ id: 'sub_new_1', status: 'trialing', trial_end: 1 })
      .mockRejectedValueOnce(new Error('card declined'))
      .mockRejectedValueOnce('plain failure');
    const results = await applySubscriptionTransfer(stripe, {
      accountId: 'acct_buddyweb',
      accountName: 'Buddyweb',
      price: '19.00 usd per month',
      decisions: [
        { action: 'create', row: row(), params: { customer: 'cus_1' } },
        { action: 'skip', row: row({ email: 'skip@example.com' }), reason: 'x' },
        {
          action: 'create',
          row: row({ id: 'sub_old2', email: 'b@example.com' }),
          params: { customer: 'cus_2' },
        },
        {
          action: 'create',
          row: row({ id: 'sub_old3', email: 'c@example.com' }),
          params: { customer: 'cus_3' },
        },
      ],
    });

    expect(stripe.subscriptions.create).toHaveBeenCalledTimes(3);
    expect(stripe.subscriptions.create).toHaveBeenNthCalledWith(
      1,
      { customer: 'cus_1' },
      { idempotencyKey: 'manifest-account-transfer-sub_old1' },
    );
    expect(results).toEqual([
      { email: 'a@example.com', subscriptionId: 'sub_new_1' },
      { email: 'b@example.com', error: 'card declined' },
      { email: 'c@example.com', error: 'plain failure' },
    ]);
  });
});
