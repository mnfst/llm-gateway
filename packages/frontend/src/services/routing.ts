import { useLocation } from '@solidjs/router';

/** decodeURIComponent that answers the text as it is when a `%` is malformed, instead of throwing. */
export function safeDecodeURIComponent(value: string): string {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

export function useAgentName(): () => string | null {
  const location = useLocation();
  return () => {
    const match = location.pathname.match(/^\/keys\/([^/]+)/);
    return match?.[1] ? safeDecodeURIComponent(match[1]) : null;
  };
}

export function agentPath(agentName: string | null, sub: string): string {
  return agentName ? `/keys/${encodeURIComponent(agentName)}${sub}` : '/';
}

/**
 * Maps a legacy /agents/* or /harnesses/* address to its /keys home in one
 * hop. The old /limits, /messages and /workflow sub-paths go straight to their
 * final pages (the Guardrails, Requests and Routing tabs), so no address
 * chains two redirects.
 */
export function legacyKeyPath(pathname: string, search: string, hash: string): string {
  const match = pathname.match(/^\/(?:agents|harnesses)\/([^/]+)(\/.*)?$/);
  if (!match) return `/keys${search}${hash}`;
  const encodedName = match[1]!;
  const sub = match[2] ?? '';
  const tab = sub.replace(/\/+$/, '');
  if (tab === '/messages') return `/keys/${encodedName}/requests${search}${hash}`;
  if (tab === '/limits') return `/keys/${encodedName}/guardrails${search}${hash}`;
  if (tab === '/workflow') return `/keys/${encodedName}/routing${search}${hash}`;
  return `/keys/${encodedName}${sub}${search}${hash}`;
}
