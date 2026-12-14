import { useLocation } from '@solidjs/router';

export function useAgentName(): () => string | null {
  const location = useLocation();
  return () => {
    const match = location.pathname.match(/^\/keys\/([^/]+)/);
    return match?.[1] ? decodeURIComponent(match[1]) : null;
  };
}

export function agentPath(agentName: string | null, sub: string): string {
  return agentName ? `/keys/${encodeURIComponent(agentName)}${sub}` : '/';
}

/**
 * Maps a legacy /agents/* or /harnesses/* address to its /keys home in one
 * hop. The old /limits and /messages sub-paths go straight to their final
 * pages, so no address chains two redirects.
 */
export function legacyKeyPath(pathname: string, search: string, hash: string): string {
  const match = pathname.match(/^\/(?:agents|harnesses)\/([^/]+)(\/.*)?$/);
  if (!match) return `/keys${search}${hash}`;
  const encodedName = match[1]!;
  const sub = match[2] ?? '';
  const tab = sub.replace(/\/+$/, '');
  if (tab === '/messages') {
    const params = new URLSearchParams(search);
    params.set('agent', decodeURIComponent(encodedName));
    return `/messages?${params.toString()}${hash}`;
  }
  if (tab === '/limits') return `/keys/${encodedName}/guardrails${search}${hash}`;
  return `/keys/${encodedName}${sub}${search}${hash}`;
}
