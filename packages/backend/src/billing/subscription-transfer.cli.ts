import 'dotenv/config';
import { readFileSync } from 'fs';
import Stripe from 'stripe';

import {
  applySubscriptionTransfer,
  describeSubscriptionTransfer,
  parseSubscriptionExport,
  planSubscriptionTransfer,
  type TransferStripe,
} from './subscription-transfer';

/**
 * Creates on the Buddyweb Stripe account the subscriptions exported from the
 * former account (MNFST, Inc.). Run it after the deploy that switches the keys,
 * once the customers are copied.
 *
 *   npm run billing:transfer-subscriptions --workspace=packages/backend -- <export.csv>
 *   npm run billing:transfer-subscriptions --workspace=packages/backend -- <export.csv> --apply --account=acct_...
 *
 * <export.csv> is Billing > Subscriptions > Export on the former account.
 * Reads STRIPE_SECRET_KEY and STRIPE_PRO_PRICE_ID of the Buddyweb account.
 * Without --apply it only prints what it would create. --apply also requires
 * --account with the id the preview printed, so a key from the wrong account
 * never writes. --allow-link charges a customer's Stripe Link payment method
 * when they have no card.
 */

export interface MainDeps {
  argv?: string[];
  env?: NodeJS.ProcessEnv;
  logger?: { log: (message: string) => void };
  readFile?: (path: string) => string;
  stripe?: (secretKey: string) => TransferStripe;
  now?: number;
}

function requireEnv(env: NodeJS.ProcessEnv, name: string): string {
  const value = env[name]?.trim();
  if (!value) throw new Error(`Set ${name} to the Buddyweb account's value`);
  return value;
}

/* istanbul ignore next -- thin adapter over the Stripe SDK */
function realStripe(secretKey: string): TransferStripe {
  const client = new Stripe(secretKey);
  return {
    accounts: { retrieveCurrent: () => client.accounts.retrieveCurrent() },
    prices: { retrieve: (id) => client.prices.retrieve(id) },
    customers: {
      retrieve: (id) => client.customers.retrieve(id),
      listPaymentMethods: (id, params) => client.customers.listPaymentMethods(id, params),
    },
    subscriptions: {
      list: (params) => client.subscriptions.list(params),
      create: (params, options) => client.subscriptions.create(params, options),
    },
  };
}

export async function main(deps: MainDeps = {}): Promise<void> {
  const argv = deps.argv ?? process.argv.slice(2);
  const env = deps.env ?? process.env;
  const logger = deps.logger ?? console;
  const file = argv.find((arg) => !arg.startsWith('--'));
  if (!file) throw new Error('Pass the path of the subscriptions export (CSV)');
  const apply = argv.includes('--apply');
  const allowLink = argv.includes('--allow-link');
  const expectedAccount = argv.find((arg) => arg.startsWith('--account='))?.slice(10);

  const rows = parseSubscriptionExport((deps.readFile ?? ((p) => readFileSync(p, 'utf8')))(file));
  const stripe = (deps.stripe ?? realStripe)(requireEnv(env, 'STRIPE_SECRET_KEY'));
  const plan = await planSubscriptionTransfer(
    stripe,
    rows,
    requireEnv(env, 'STRIPE_PRO_PRICE_ID'),
    deps.now,
    { allowLink },
  );

  logger.log(apply ? 'Subscription transfer (APPLY)' : 'Subscription transfer (DRY RUN)');
  for (const line of describeSubscriptionTransfer(plan)) logger.log(line);
  if (!apply) {
    logger.log(
      `Dry run: nothing was created. Rerun with --apply --account=${plan.accountId} to create them.`,
    );
    return;
  }
  if (expectedAccount !== plan.accountId) {
    throw new Error(
      `--account=${expectedAccount ?? ''} does not match the key's account ${plan.accountId}. Nothing was created.`,
    );
  }

  const results = await applySubscriptionTransfer(stripe, plan);
  for (const result of results) {
    logger.log(
      result.subscriptionId
        ? `  CREATED ${result.email}: ${result.subscriptionId}`
        : `  FAILED  ${result.email}: ${result.error}`,
    );
  }
  const failed = results.filter((r) => r.error).length;
  logger.log(`Done: ${results.length - failed} created, ${failed} failed.`);
  if (failed > 0) process.exitCode = 1;
}

/* istanbul ignore next -- process entry point */
if (require.main === module) {
  main().catch((err) => {
    console.error(err instanceof Error ? err.message : err);
    process.exit(1);
  });
}
