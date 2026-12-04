jest.mock('fs', () => ({ readFileSync: jest.fn() }));

import { readFileSync } from 'fs';
import { main } from './subscription-transfer.cli';
import type { TransferStripe } from './subscription-transfer';

const EXPORT =
  'id,Customer ID,Customer Email,Status,Amount,Currency,Interval,Current Period End (UTC),Cancel At Period End\n' +
  'sub_old1,cus_1,a@example.com,active,19.00,usd,month,2999-12-05 08:56,false\n';

const ENV = { STRIPE_SECRET_KEY: 'sk_test_x', STRIPE_PRO_PRICE_ID: 'price_pro' };

function fakeStripe(create = jest.fn().mockResolvedValue({ id: 'sub_new', status: 'trialing' })) {
  return {
    accounts: { retrieveCurrent: jest.fn().mockResolvedValue({ id: 'acct_b', settings: null }) },
    prices: {
      retrieve: jest.fn().mockResolvedValue({
        unit_amount: 1900,
        currency: 'usd',
        recurring: { interval: 'month' },
      }),
    },
    customers: {
      retrieve: jest.fn().mockResolvedValue({
        id: 'cus_1',
        invoice_settings: { default_payment_method: 'pm_1' },
      }),
      listPaymentMethods: jest.fn(),
    },
    subscriptions: { list: jest.fn().mockResolvedValue({ data: [] }), create },
  } as unknown as TransferStripe & { subscriptions: { create: jest.Mock } };
}

function run(argv: string[], stripe = fakeStripe(), env: NodeJS.ProcessEnv = ENV) {
  const log = jest.fn();
  const factory = jest.fn(() => stripe);
  const promise = main({
    argv,
    env,
    logger: { log },
    readFile: () => EXPORT,
    stripe: factory,
  });
  return { promise, log, stripe, factory };
}

describe('subscription-transfer CLI', () => {
  afterEach(() => {
    process.exitCode = undefined;
  });

  it('needs the export path and the Buddyweb settings', async () => {
    await expect(run([]).promise).rejects.toThrow('Pass the path of the subscriptions export');
    await expect(run(['x.csv'], fakeStripe(), {}).promise).rejects.toThrow(
      "Set STRIPE_SECRET_KEY to the Buddyweb account's value",
    );
    await expect(run(['x.csv'], fakeStripe(), { STRIPE_SECRET_KEY: 'sk' }).promise).rejects.toThrow(
      "Set STRIPE_PRO_PRICE_ID to the Buddyweb account's value",
    );
  });

  it('only prints in dry-run mode, with the command to apply', async () => {
    const { promise, log, stripe, factory } = run(['x.csv']);
    await promise;
    expect(factory).toHaveBeenCalledWith('sk_test_x');
    expect(stripe.subscriptions.create).not.toHaveBeenCalled();
    expect(log).toHaveBeenCalledWith('Subscription transfer (DRY RUN)');
    expect(log).toHaveBeenCalledWith(
      '  CREATE a@example.com cus_1: first charge on 2999-12-05 08:56 UTC (was sub_old1), pays with customer default',
    );
    expect(log).toHaveBeenLastCalledWith(
      'Dry run: nothing was created. Rerun with --apply --account=acct_b to create them.',
    );
  });

  it('refuses to apply without the matching account id', async () => {
    for (const argv of [
      ['x.csv', '--apply'],
      ['x.csv', '--apply', '--account=acct_other'],
    ]) {
      const { promise, stripe } = run(argv);
      await expect(promise).rejects.toThrow(/does not match the key's account acct_b/);
      expect(stripe.subscriptions.create).not.toHaveBeenCalled();
    }
  });

  it('creates the subscriptions and reports the result', async () => {
    const { promise, log, stripe } = run(['x.csv', '--apply', '--account=acct_b']);
    await promise;
    expect(stripe.subscriptions.create).toHaveBeenCalledTimes(1);
    expect(log).toHaveBeenCalledWith('Subscription transfer (APPLY)');
    expect(log).toHaveBeenCalledWith('  CREATED a@example.com: sub_new');
    expect(log).toHaveBeenLastCalledWith('Done: 1 created, 0 failed.');
    expect(process.exitCode).toBeUndefined();
  });

  it('passes --allow-link to the plan', async () => {
    const stripe = fakeStripe();
    (stripe.customers.retrieve as jest.Mock).mockResolvedValue({
      id: 'cus_1',
      invoice_settings: null,
      default_source: null,
    });
    (stripe.customers.listPaymentMethods as jest.Mock).mockResolvedValue({
      data: [{ id: 'pm_l', type: 'link', created: 1 }],
    });
    const { promise, log } = run(['x.csv', '--allow-link'], stripe);
    await promise;
    expect(log).toHaveBeenCalledWith(expect.stringContaining('pays with link pm_l'));
  });

  it('exits with an error code when a creation fails', async () => {
    const stripe = fakeStripe(jest.fn().mockRejectedValue(new Error('card declined')));
    const { promise, log } = run(['x.csv', '--apply', '--account=acct_b'], stripe);
    await promise;
    expect(log).toHaveBeenCalledWith('  FAILED  a@example.com: card declined');
    expect(log).toHaveBeenLastCalledWith('Done: 0 created, 1 failed.');
    expect(process.exitCode).toBe(1);
  });

  it('falls back to process argv, env, console and the file system', async () => {
    jest.mocked(readFileSync).mockReturnValue(EXPORT);
    const argv = jest.replaceProperty(process, 'argv', ['node', 'cli.js', 'export.csv']);
    const prevKey = process.env['STRIPE_SECRET_KEY'];
    const prevPrice = process.env['STRIPE_PRO_PRICE_ID'];
    process.env['STRIPE_SECRET_KEY'] = 'sk_env';
    process.env['STRIPE_PRO_PRICE_ID'] = 'price_env';
    const logSpy = jest.spyOn(console, 'log').mockImplementation(() => undefined);
    try {
      await main({ stripe: () => fakeStripe() });
      expect(readFileSync).toHaveBeenCalledWith('export.csv', 'utf8');
      expect(logSpy).toHaveBeenCalledWith('Subscription transfer (DRY RUN)');
    } finally {
      argv.restore();
      logSpy.mockRestore();
      if (prevKey === undefined) delete process.env['STRIPE_SECRET_KEY'];
      else process.env['STRIPE_SECRET_KEY'] = prevKey;
      if (prevPrice === undefined) delete process.env['STRIPE_PRO_PRICE_ID'];
      else process.env['STRIPE_PRO_PRICE_ID'] = prevPrice;
    }
  });
});
