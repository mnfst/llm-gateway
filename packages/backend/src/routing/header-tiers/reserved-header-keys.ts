/**
 * Headers a custom tier cannot be triggered by: they carry a credential.
 * A leaf module, so the workflow code can read it without importing the
 * header-tier service (which imports the workflow code).
 */
export const RESERVED_HEADER_KEYS = new Set<string>([
  'authorization',
  'cookie',
  'set-cookie',
  'proxy-authorization',
  'x-api-key',
]);
