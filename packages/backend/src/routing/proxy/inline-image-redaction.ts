const INLINE_IMAGE_DATA_URL_RE = /^data:(image\/[a-z0-9.+-]+)(?:;[^,]*)?;base64,/i;

export function redactInlineImageDataUrls<T>(value: T): T {
  return redactValue(value).value as T;
}

interface RedactResult {
  value: unknown;
  changed: boolean;
}

function redactValue(value: unknown): RedactResult {
  if (typeof value === 'string') return redactString(value);
  if (Array.isArray(value)) return redactArray(value);
  if (!isPlainRecord(value)) return { value, changed: false };

  const inlineData = inlineImageDataMarker(value);
  const entries = Object.entries(value);
  // Most bodies carry no inline image, so the copy is only made once a key
  // actually changes; until then the original object is returned as is.
  let out: Record<string, unknown> | undefined;
  entries.forEach(([key, nested], index) => {
    // Provider-native image blocks keep the bytes in `data`; the sibling
    // fields are still walked so nothing nested beside them survives.
    const result: RedactResult =
      inlineData !== null && key === 'data'
        ? { value: inlineData, changed: true }
        : redactValue(nested);
    if (!result.changed && out === undefined) return;
    out ??= copyEntries(entries, index);
    out[key] = result.value;
  });
  return out ? { value: out, changed: true } : { value, changed: false };
}

function copyEntries(entries: [string, unknown][], count: number): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (let i = 0; i < count; i++) out[entries[i][0]] = entries[i][1];
  return out;
}

function redactArray(values: unknown[]): RedactResult {
  let changed = false;
  const out = values.map((item) => {
    const result = redactValue(item);
    changed ||= result.changed;
    return result.value;
  });
  return changed ? { value: out, changed } : { value: values, changed: false };
}

function redactString(value: string): RedactResult {
  const match = INLINE_IMAGE_DATA_URL_RE.exec(value);
  if (!match) return { value, changed: false };
  return { value: describeInlineImage(match[1], value.slice(match[0].length)), changed: true };
}

// Provider-native image blocks carry the bytes in a `data` field next to the
// mime type instead of inside a data URL: Anthropic `source: { type: 'base64',
// media_type, data }` and Google `inline_data: { mime_type, data }` (also
// camel-cased as `inlineData` / `mimeType`). Match on the shape, not the parent
// key, so both wire formats and their casing variants are covered.
const INLINE_MIME_KEYS = ['media_type', 'mime_type', 'mimeType'] as const;

function inlineImageDataMarker(value: Record<string, unknown>): string | null {
  const data = value['data'];
  if (typeof data !== 'string' || data.length === 0) return null;
  const mimeKey = INLINE_MIME_KEYS.find((key) => typeof value[key] === 'string');
  if (!mimeKey) return null;
  const mimeType = value[mimeKey] as string;
  if (!/^image\//i.test(mimeType)) return null;
  return describeInlineImage(mimeType, data);
}

function describeInlineImage(mimeType: string, base64: string): string {
  const decodedBytes = estimateDecodedBase64Bytes(base64);
  return `[inline image: ${mimeType.toLowerCase()}, ${decodedBytes} bytes, ${base64.length} base64 chars]`;
}

function estimateDecodedBase64Bytes(data: string): number {
  const padding = data.endsWith('==') ? 2 : data.endsWith('=') ? 1 : 0;
  return Math.max(0, Math.floor((data.length * 3) / 4) - padding);
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return (
    typeof value === 'object' && value !== null && Object.getPrototypeOf(value) === Object.prototype
  );
}
