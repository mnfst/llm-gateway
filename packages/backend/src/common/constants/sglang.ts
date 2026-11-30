/**
 * SGLang server base URL.
 *
 * SGLang's `--host` default is `127.0.0.1` on port 30000, so a Manifest
 * instance on the same machine reaches it with no server flags while a
 * container needs the server started with `--host 0.0.0.0`. `SGLANG_HOST`
 * follows the same override convention as `OLLAMA_HOST`; SGLang itself does not
 * read this variable.
 */
export const SGLANG_HOST = process.env['SGLANG_HOST'] || 'http://localhost:30000';
