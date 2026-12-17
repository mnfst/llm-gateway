/**
 * The origin of this process's own HTTP listener, as main.ts binds it: the
 * route test calls the gateway here rather than at the public URL
 * (BETTER_AUTH_URL), which a reverse proxy or a remapped Docker port can make
 * unreachable from inside the process. A wildcard or unset bind address is
 * reached on loopback.
 */
export function listenerOrigin(port: number, bindAddress: string | undefined): string {
  const host =
    !bindAddress || bindAddress === '0.0.0.0' || bindAddress === '::' ? '127.0.0.1' : bindAddress;
  return `http://${host.includes(':') ? `[${host}]` : host}:${port}`;
}
