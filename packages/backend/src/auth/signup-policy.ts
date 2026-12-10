/**
 * Whether new accounts may be created on this install (discussion #2715).
 *
 * `SIGNUPS_ENABLED=true` keeps registration open and `SIGNUPS_ENABLED=false`
 * closes it. Unset, it follows the deployment mode: open on Manifest Cloud,
 * closed on self-hosted, where an instance reachable from the network would
 * otherwise let anyone register. The first account is always allowed, so the
 * setup wizard still creates the admin on a fresh install.
 *
 * Leaf module: nothing here imports Better Auth, so the unit suite (which
 * cannot load that ESM-only package) covers it, and `setup.service.ts` can
 * report the same answer to the dashboard.
 */
import { isSelfHosted } from '../common/utils/detect-self-hosted';

const TRUTHY = new Set(['true', '1', 'yes', 'on']);
const FALSEY = new Set(['false', '0', 'no', 'off']);

export const SIGNUPS_DISABLED_MESSAGE =
  'Sign-ups are closed on this Manifest instance. Ask its administrator for access.';

export function signupsEnabled(
  env: NodeJS.ProcessEnv = process.env,
  selfHosted: () => boolean = isSelfHosted,
): boolean {
  const raw = env['SIGNUPS_ENABLED']?.trim().toLowerCase();
  if (raw && TRUTHY.has(raw)) return true;
  if (raw && FALSEY.has(raw)) return false;
  return !selfHosted();
}

interface Queryable {
  query(sql: string): Promise<{ rows: Array<{ exists: boolean }> }>;
}

/**
 * True when a new user row may be inserted: sign-ups are open, or no user
 * exists yet (the first-run setup wizard creating the admin).
 */
export async function canCreateUser(db: Queryable, enabled: boolean): Promise<boolean> {
  if (enabled) return true;
  const { rows } = await db.query('SELECT EXISTS (SELECT 1 FROM "user") AS "exists"');
  return rows[0]?.exists !== true;
}
