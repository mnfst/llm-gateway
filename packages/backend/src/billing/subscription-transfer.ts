import type Stripe from 'stripe';

/**
 * Recreates on the Buddyweb Stripe account the subscriptions that were paid on
 * the former account (MNFST, Inc.).
 *
 * Stripe copies customers and their cards between accounts, under the same
 * customer id, but never subscriptions. For each active subscription in the
 * former account's export, this module creates one on the Buddyweb account:
 *   - for the same customer, on the Buddyweb Pro price, which must charge the
 *     same amount, currency and interval as the old subscription;
 *   - without automatic tax, so the subscriber keeps paying the same amount;
 *   - with `trial_end` at the end of the period already paid, which is how
 *     Stripe starts a subscription without charging until a given date. The
 *     first charge falls on the date the old subscription would have renewed.
 *
 * better-auth's webhook then records each subscription, finding the user by
 * the customer id that migration 1803300000000 kept. The metadata key below
 * tells `auth.instance.ts` not to send the "subscription confirmed" email,
 * because nothing changes for the subscriber.
 */

/** Metadata key set on every subscription this module creates. */
export const ACCOUNT_TRANSFER_METADATA_KEY = 'manifest_account_transfer';

/** True for a subscription created by this module. */
export function isAccountTransferSubscription(
  subscription: Pick<Stripe.Subscription, 'metadata'> | null | undefined,
): boolean {
  return Boolean(subscription?.metadata?.[ACCOUNT_TRANSFER_METADATA_KEY]);
}

/** A subscription must start at least this far in the future, or be created by hand. */
export const MIN_LEAD_MS = 60 * 60 * 1000;

/** Statuses of the former account's subscriptions that are transferred. */
const TRANSFERRED_STATUSES = new Set(['active', 'trialing']);

/** Statuses of a Buddyweb subscription that mean the customer is already transferred. */
const ENDED_STATUSES = new Set(['canceled', 'incomplete_expired']);

export interface ExportedSubscription {
  id: string;
  customerId: string;
  email: string;
  status: string;
  amount: string;
  currency: string;
  interval: string;
  periodEnd: string;
  cancelAtPeriodEnd: boolean;
}

/** Parses an RFC 4180 CSV document into rows of cells. */
export function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const char = text[i];
    if (quoted) {
      if (char === '"' && text[i + 1] === '"') {
        cell += '"';
        i++;
      } else if (char === '"') {
        quoted = false;
      } else {
        cell += char;
      }
    } else if (char === '"') {
      quoted = true;
    } else if (char === ',') {
      row.push(cell);
      cell = '';
    } else if (char === '\n' || char === '\r') {
      if (char === '\r' && text[i + 1] === '\n') i++;
      row.push(cell);
      rows.push(row);
      row = [];
      cell = '';
    } else {
      cell += char;
    }
  }
  if (cell !== '' || row.length > 0) {
    row.push(cell);
    rows.push(row);
  }
  return rows;
}

const COLUMNS = {
  id: 'id',
  customerId: 'Customer ID',
  email: 'Customer Email',
  status: 'Status',
  amount: 'Amount',
  currency: 'Currency',
  interval: 'Interval',
  periodEnd: 'Current Period End (UTC)',
  cancelAtPeriodEnd: 'Cancel At Period End',
} as const;

/** Reads the CSV the Stripe Dashboard exports from Billing > Subscriptions. */
export function parseSubscriptionExport(text: string): ExportedSubscription[] {
  const [header, ...rows] = parseCsv(text.replace(/^﻿/, ''));
  if (!header) throw new Error('The export is empty');
  const index = Object.fromEntries(
    Object.entries(COLUMNS).map(([key, name]) => {
      const at = header.indexOf(name);
      if (at === -1) throw new Error(`The export has no "${name}" column`);
      return [key, at];
    }),
  ) as Record<keyof typeof COLUMNS, number>;
  return rows
    .filter((cells) => cells.some((cell) => cell.trim() !== ''))
    .map((cells) => ({
      id: cells[index.id],
      customerId: cells[index.customerId],
      email: cells[index.email],
      status: cells[index.status],
      amount: cells[index.amount],
      currency: cells[index.currency].toLowerCase(),
      interval: cells[index.interval],
      periodEnd: cells[index.periodEnd],
      cancelAtPeriodEnd: cells[index.cancelAtPeriodEnd] === 'true',
    }));
}

/** "2026-12-05 08:56", as the export writes it in UTC, to Unix seconds. */
export function exportDateToUnix(value: string): number {
  const match = /^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2})(?::(\d{2}))?$/.exec(value.trim());
  if (!match) throw new Error(`Unreadable period end "${value}"`);
  const [, year, month, day, hour, minute, second = '0'] = match;
  return Date.UTC(+year, +month - 1, +day, +hour, +minute, +second) / 1000;
}

/** The slice of the Stripe client this module calls. */
export interface TransferStripe {
  accounts: { retrieveCurrent(): Promise<Pick<Stripe.Account, 'id' | 'settings'>> };
  prices: {
    retrieve(
      id: string,
    ): Promise<Pick<Stripe.Price, 'id' | 'unit_amount' | 'currency' | 'recurring'>>;
  };
  customers: {
    retrieve(id: string): Promise<Stripe.Customer | Stripe.DeletedCustomer>;
    listPaymentMethods(
      id: string,
      params: { limit: number },
    ): Promise<{ data: Array<Pick<Stripe.PaymentMethod, 'id' | 'type' | 'created'>> }>;
  };
  subscriptions: {
    list(params: { customer: string; status: 'all'; limit: number }): Promise<{
      data: Array<Pick<Stripe.Subscription, 'id' | 'status'>>;
    }>;
    create(
      params: Stripe.SubscriptionCreateParams,
      options: { idempotencyKey: string },
    ): Promise<Pick<Stripe.Subscription, 'id' | 'status' | 'trial_end'>>;
  };
}

export type TransferDecision =
  | {
      action: 'create';
      row: ExportedSubscription;
      params: Stripe.SubscriptionCreateParams;
      /** How the payment method was chosen, shown in the preview. */
      payment?: string;
    }
  | { action: 'skip'; row: ExportedSubscription; reason: string };

export interface TransferPlan {
  accountId: string;
  accountName: string | null;
  price: string;
  decisions: TransferDecision[];
}

function priceLabel(amountMinor: number | null, currency: string, interval: string | undefined) {
  return `${((amountMinor ?? 0) / 100).toFixed(2)} ${currency} per ${interval ?? 'one-time'}`;
}

/**
 * The payment method to charge. Checkout stores it on the subscription, not on
 * the customer, and subscriptions are not copied, so a copied customer usually
 * has no default. Then the newest card wins: it is the one the subscriber used
 * for their latest checkout.
 */
async function defaultPaymentMethod(
  stripe: TransferStripe,
  customer: Stripe.Customer,
  allowLink: boolean,
): Promise<{ id?: string; note?: string; error?: string }> {
  if (customer.invoice_settings?.default_payment_method || customer.default_source) {
    return { note: 'customer default' };
  }
  const { data } = await stripe.customers.listPaymentMethods(customer.id, { limit: 20 });
  const cards = data.filter((pm) => pm.type === 'card').sort((a, b) => b.created - a.created);
  if (cards.length > 0) {
    const newest = cards[0];
    return {
      id: newest.id,
      note:
        cards.length === 1 ? `card ${newest.id}` : `newest of ${cards.length} cards, ${newest.id}`,
    };
  }
  if (data.length === 0)
    return { error: 'the customer has no payment method on the Buddyweb account' };
  const links = data.filter((pm) => pm.type === 'link').sort((a, b) => b.created - a.created);
  if (allowLink && links.length > 0) return { id: links[0].id, note: `link ${links[0].id}` };
  const found = data.map((pm) => `${pm.type} ${pm.id}`).join(', ');
  return { error: `no card on the Buddyweb account, only: ${found}` };
}

async function decide(
  stripe: TransferStripe,
  row: ExportedSubscription,
  priceId: string,
  now: number,
  allowLink: boolean,
): Promise<TransferDecision> {
  if (!TRANSFERRED_STATUSES.has(row.status)) {
    return { action: 'skip', row, reason: `status is ${row.status}` };
  }
  if (row.cancelAtPeriodEnd) {
    return { action: 'skip', row, reason: 'the subscriber cancelled at period end' };
  }
  const trialEnd = exportDateToUnix(row.periodEnd);
  if (trialEnd * 1000 - now < MIN_LEAD_MS) {
    return {
      action: 'skip',
      row,
      reason: `it renews on ${row.periodEnd} UTC, too soon to move without a charge on the former account`,
    };
  }
  const customer = await stripe.customers.retrieve(row.customerId);
  if (customer.deleted) {
    return { action: 'skip', row, reason: 'the customer is deleted on the Buddyweb account' };
  }
  const existing = await stripe.subscriptions.list({
    customer: row.customerId,
    status: 'all',
    limit: 10,
  });
  const live = existing.data.find((sub) => !ENDED_STATUSES.has(sub.status));
  if (live) {
    return { action: 'skip', row, reason: `already has ${live.id} (${live.status})` };
  }
  const payment = await defaultPaymentMethod(stripe, customer, allowLink);
  if (payment.error) return { action: 'skip', row, reason: payment.error };
  return {
    action: 'create',
    row,
    payment: payment.note,
    params: {
      customer: row.customerId,
      items: [{ price: priceId }],
      trial_end: trialEnd,
      automatic_tax: { enabled: false },
      off_session: true,
      ...(payment.id ? { default_payment_method: payment.id } : {}),
      metadata: {
        [ACCOUNT_TRANSFER_METADATA_KEY]: 'mnfst-inc-to-buddyweb',
        former_subscription_id: row.id,
      },
    },
  };
}

/**
 * Reads the Buddyweb account and decides, for each exported subscription,
 * whether to create it. Throws when the Buddyweb Pro price does not charge
 * what the subscribers pay today.
 */
export async function planSubscriptionTransfer(
  stripe: TransferStripe,
  rows: ExportedSubscription[],
  priceId: string,
  now: number = Date.now(),
  options: { allowLink?: boolean } = {},
): Promise<TransferPlan> {
  const account = await stripe.accounts.retrieveCurrent();
  const price = await stripe.prices.retrieve(priceId);
  const label = priceLabel(price.unit_amount, price.currency, price.recurring?.interval);
  for (const row of rows.filter((r) => TRANSFERRED_STATUSES.has(r.status))) {
    const sameAmount = Math.round(Number(row.amount) * 100) === price.unit_amount;
    const sameCurrency = row.currency === price.currency;
    const sameInterval = row.interval === price.recurring?.interval;
    if (!sameAmount || !sameCurrency || !sameInterval) {
      throw new Error(
        `${row.email} pays ${row.amount} ${row.currency} per ${row.interval}, ` +
          `but the Buddyweb price ${priceId} charges ${label}. Nothing was created.`,
      );
    }
  }
  const decisions: TransferDecision[] = [];
  for (const row of rows) {
    decisions.push(await decide(stripe, row, priceId, now, options.allowLink ?? false));
  }
  return {
    accountId: account.id,
    accountName: account.settings?.dashboard?.display_name ?? null,
    price: label,
    decisions,
  };
}

export function describeSubscriptionTransfer(plan: TransferPlan): string[] {
  const lines = [
    `Buddyweb account: ${plan.accountId} (${plan.accountName ?? 'no display name'})`,
    `Pro price: ${plan.price}, no tax added`,
  ];
  for (const decision of plan.decisions) {
    const who = `${decision.row.email} ${decision.row.customerId}`;
    lines.push(
      decision.action === 'create'
        ? `  CREATE ${who}: first charge on ${decision.row.periodEnd} UTC (was ${decision.row.id}), pays with ${decision.payment ?? 'customer default'}`
        : `  SKIP   ${who}: ${decision.reason}`,
    );
  }
  const toCreate = plan.decisions.filter((d) => d.action === 'create').length;
  lines.push(`${toCreate} to create, ${plan.decisions.length - toCreate} skipped`);
  return lines;
}

export interface TransferResult {
  email: string;
  subscriptionId?: string;
  error?: string;
}

/**
 * Creates the planned subscriptions one by one. The idempotency key is the
 * former subscription id, so a second run never creates a duplicate.
 */
export async function applySubscriptionTransfer(
  stripe: TransferStripe,
  plan: TransferPlan,
): Promise<TransferResult[]> {
  const results: TransferResult[] = [];
  for (const decision of plan.decisions) {
    if (decision.action !== 'create') continue;
    try {
      const created = await stripe.subscriptions.create(decision.params, {
        idempotencyKey: `manifest-account-transfer-${decision.row.id}`,
      });
      results.push({ email: decision.row.email, subscriptionId: created.id });
    } catch (err) {
      results.push({
        email: decision.row.email,
        error: err instanceof Error ? err.message : String(err),
      });
    }
  }
  return results;
}
