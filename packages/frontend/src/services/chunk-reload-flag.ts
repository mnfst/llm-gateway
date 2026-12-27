const key = (chunk: string) => `manifest:chunk-reload:${chunk}`;

/** True when this chunk already had its automatic reload, or when storage cannot tell. */
export function hasReloaded(chunk: string): boolean {
  try {
    return sessionStorage.getItem(key(chunk)) !== null;
  } catch {
    return true;
  }
}

/** Claim the automatic reload. False when it is taken, or cannot be recorded: reloading would then loop. */
export function rememberReload(chunk: string): boolean {
  if (hasReloaded(chunk)) return false;
  try {
    sessionStorage.setItem(key(chunk), '1');
    return true;
  } catch {
    return false;
  }
}

/** The chunk loaded: its next failure may reload again. */
export function forgetReload(chunk: string): void {
  try {
    sessionStorage.removeItem(key(chunk));
  } catch {
    // Storage is blocked, so nothing was recorded.
  }
}
