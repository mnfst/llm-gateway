/**
 * The origin of this process's own HTTP listener, as main.ts binds it: the
 * route test calls the gateway here rather than at the public URL
 * (BETTER_AUTH_URL), which a reverse proxy or a remapped Docker port can make
 * unreachable from inside the process. A wildcard or unset bind address is
 * reached on loopback.
 *
 * Null for a scoped IPv6 address (`fe80::1%eth0`): a URL cannot carry the
 * zone, so fetch cannot reach that listener.
 */
export function listenerOrigin(port: number, bindAddress: string | undefined): string | null {
  const host =
    !bindAddress || bindAddress === '0.0.0.0' || bindAddress === '::' ? '127.0.0.1' : bindAddress;
  if (host.includes('%')) return null;
  return `http://${host.includes(':') ? `[${host}]` : host}:${port}`;
}
