/**
 * SGLang server base URL.
 *
 * SGLang binds 0.0.0.0:30000 by default, so a Manifest instance running
 * outside Docker reaches it over loopback with no flags. `SGLANG_HOST` follows
 * the same override convention as `OLLAMA_HOST`; SGLang itself does not read
 * this variable.
 */
export const SGLANG_HOST = process.env['SGLANG_HOST'] || 'http://localhost:30000';
