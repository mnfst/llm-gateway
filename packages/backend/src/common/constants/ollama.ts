const DEFAULT_OLLAMA_HOST = 'http://localhost:11434';

/**
 * Normalizes an OLLAMA_HOST value into a base URL without trailing slashes or `/v1`.
 * Prepends `http://` when no scheme is provided (matching Ollama's `host:port` convention).
 */
export function normalizeOllamaHost(raw: string | undefined): string {
  const trimmed = raw?.trim();
  if (!trimmed) {
    return DEFAULT_OLLAMA_HOST;
  }
  const withScheme = /^[a-z][a-z0-9+.-]*:\/\//i.test(trimmed) ? trimmed : `http://${trimmed}`;
  return withScheme.replace(/\/+$/, '').replace(/\/v1$/i, '').replace(/\/+$/, '');
}

/** Ollama server base URL. Respects OLLAMA_HOST env var (Ollama's own convention). */
export const OLLAMA_HOST = normalizeOllamaHost(process.env['OLLAMA_HOST']);

/** Ollama Cloud managed-service base URL. */
export const OLLAMA_CLOUD_HOST = 'https://ollama.com';
