import { isSafeInternalRedirect } from './auth-redirects.js';

const STORAGE_KEY = 'manifest_pending_destination';
/** A link followed a day ago is not what the person wants now. */
const MAX_AGE_MS = 24 * 60 * 60 * 1000;

interface Stored {
  path: string;
  at: number;
}

/**
 * A page the person asked for before they had an account, such as the model a
 * "Get" link on the site points to. It is kept in this browser, so it survives
 * sign-up, an email confirmed in another tab, the welcome, setup and discovery
 * steps, and opens once they reach the dashboard.
 */
export function rememberDestination(path: string): void {
  if (!isSafeInternalRedirect(path)) return;
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify({ path, at: Date.now() } satisfies Stored));
  } catch {
    // Storage can be off (private mode): the link still opens the page now.
  }
}

/** The page still to open, if any. It is forgotten once read. */
export function takeDestination(): string | null {
  let stored: Stored | null = null;
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw === null) return null;
    localStorage.removeItem(STORAGE_KEY);
    stored = JSON.parse(raw) as Stored;
  } catch {
    return null;
  }
  if (!stored || typeof stored.path !== 'string' || typeof stored.at !== 'number') return null;
  if (Date.now() - stored.at > MAX_AGE_MS) return null;
  return isSafeInternalRedirect(stored.path) ? stored.path : null;
}
