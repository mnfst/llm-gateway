/**
 * Whether new accounts may be created on this install (discussion #2715).
 *
 * Registration is closed unless `SIGNUPS_ENABLED=true`, on Manifest Cloud and
 * on self-hosted installs alike: an instance reachable from the network would
 * otherwise let anyone register. The first account is always allowed, so the
 * setup wizard still creates the admin on a fresh install.
 *
 * Leaf module: nothing here imports Better Auth, so the unit suite (which
 * cannot load that ESM-only package) covers it, and `setup.service.ts` can
 * report the same answer to the dashboard.
 */
import { AsyncLocalStorage } from 'node:async_hooks';

const TRUTHY = new Set(['true', '1', 'yes', 'on']);

export const SELF_HOSTING_GUIDE_URL = 'https://manifest.build/docs/self-hosted';

export const SIGNUPS_DISABLED_MESSAGE =
  'Sign-ups are closed on this Manifest instance. Ask its administrator for access.';

export const CLOUD_SIGNUPS_DISABLED_MESSAGE = `Manifest Cloud doesn't accept new accounts. Run Manifest on your own server: ${SELF_HOSTING_GUIDE_URL}`;

/** What a refused sign-up is told: Manifest Cloud has no administrator to ask. */
export function signupsDisabledMessage(selfHosted: boolean): string {
  return selfHosted ? SIGNUPS_DISABLED_MESSAGE : CLOUD_SIGNUPS_DISABLED_MESSAGE;
}

export function signupsEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
  const raw = env['SIGNUPS_ENABLED']?.trim().toLowerCase();
  return raw !== undefined && TRUTHY.has(raw);
}

/**
 * Marks the async call chain of the dev/test demo seeder (`SEED_DATA=true`),
 * which creates its fixed demo logins through `auth.api.signUpEmail()`. Only
 * code that runs inside `runAsDemoSeeder()` is exempt from closed sign-ups: an
 * HTTP sign-up never enters this scope, even while the seeder is running.
 */
const demoSeederScope = new AsyncLocalStorage<true>();

export function runAsDemoSeeder<T>(fn: () => Promise<T>): Promise<T> {
  return demoSeederScope.run(true, fn);
}

interface Queryable {
  query(sql: string): Promise<{ rows: Array<{ exists: boolean }> }>;
}

/**
 * True when a new user row may be inserted: sign-ups are open, the demo
 * seeder is creating its logins, or no user exists yet (the first-run setup
 * wizard creating the admin).
 */
export async function canCreateUser(db: Queryable, enabled: boolean): Promise<boolean> {
  if (enabled || demoSeederScope.getStore() === true) return true;
  const { rows } = await db.query('SELECT EXISTS (SELECT 1 FROM "user") AS "exists"');
  return rows[0]?.exists !== true;
}

export const UNDELIVERABLE_EMAIL_MESSAGE =
  'This email address cannot receive mail. Sign up with an address you can open.';

/** Names reserved for documentation and testing: no mailbox exists under them. */
const RESERVED_DOMAINS = ['example.com', 'example.net', 'example.org'];
const RESERVED_TLDS = ['example', 'invalid', 'test', 'localhost', 'local'];

/**
 * True when no verification email can ever reach the address: its domain is
 * one of the names RFC 2606 and RFC 6761 reserve (`example.com`, `.invalid`,
 * `.test`…). Scripts that probe the sign-up form use these, and each one costs
 * a bounced email. An address without a domain is left to Better Auth's own
 * format check.
 */
export function isUndeliverableEmail(email: string | null | undefined): boolean {
  const address = (email ?? '').trim().toLowerCase();
  const host = address.slice(address.lastIndexOf('@') + 1).replace(/\.$/, '');
  if (!address.includes('@') || !host) return false;
  if (RESERVED_TLDS.includes(host.slice(host.lastIndexOf('.') + 1))) return true;
  return RESERVED_DOMAINS.some((reserved) => host === reserved || host.endsWith(`.${reserved}`));
}
