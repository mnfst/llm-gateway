import { Logger } from '@nestjs/common';

/** The API an OpenCode Go model answers on. */
export type OpencodeGoFormat = 'openai' | 'anthropic' | 'responses';

/** OpenCode's own model list. It needs no key and names the API of each model. */
export const OPENCODE_GO_MODELS_URL = 'https://opencode.ai/zen/go/v1/models';

const CACHE_TTL_MS = 60 * 60 * 1000;
const ERROR_BACKOFF_MS = 5 * 60 * 1000;
const FETCH_TIMEOUT_MS = 10_000;

const FORMAT_BY_API: Readonly<Record<string, OpencodeGoFormat>> = {
  'chat-completions': 'openai',
  messages: 'anthropic',
  responses: 'responses',
};

/**
 * Format per model id. A model that only answers on an API the gateway does
 * not send to OpenCode (Gemini's, decisions, embeddings) is left out.
 */
export function parseOpencodeGoFormats(body: unknown): Map<string, OpencodeGoFormat> {
  const out = new Map<string, OpencodeGoFormat>();
  const data = isRecord(body) && Array.isArray(body.data) ? body.data : [];
  for (const entry of data) {
    if (!isRecord(entry) || typeof entry.id !== 'string') continue;
    const apis = [entry.recommended_api, ...(isRecord(entry.api) ? Object.keys(entry.api) : [])];
    const known = apis.find(
      (api): api is string => typeof api === 'string' && Object.hasOwn(FORMAT_BY_API, api),
    );
    if (known) out.set(entry.id.toLowerCase(), FORMAT_BY_API[known]);
  }
  return out;
}

/**
 * Keeps the formats in memory for an hour. Only the first read waits for the
 * network; later ones answer from the last good copy while it refreshes.
 */
export class OpencodeGoFormats {
  private readonly logger = new Logger(OpencodeGoFormats.name);
  private formats = new Map<string, OpencodeGoFormat>();
  private expiresAt = 0;
  private inflight: Promise<void> | null = null;

  async resolve(bareModelId: string): Promise<OpencodeGoFormat | null> {
    if (Date.now() >= this.expiresAt) {
      this.inflight ??= this.load().finally(() => {
        this.inflight = null;
      });
      if (this.formats.size === 0) await this.inflight;
    }
    return this.formats.get(bareModelId.toLowerCase()) ?? null;
  }

  private async load(): Promise<void> {
    let ttl = ERROR_BACKOFF_MS;
    try {
      const res = await fetch(OPENCODE_GO_MODELS_URL, {
        signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const formats = parseOpencodeGoFormats(await res.json());
      if (formats.size === 0) throw new Error('no model names its API');
      this.formats = formats;
      ttl = CACHE_TTL_MS;
    } catch (err) {
      this.logger.warn(`Could not read which API OpenCode Go models use: ${String(err)}`);
    }
    this.expiresAt = Date.now() + ttl;
  }
}

function isRecord(raw: unknown): raw is Record<string, unknown> {
  return typeof raw === 'object' && raw !== null && !Array.isArray(raw);
}
