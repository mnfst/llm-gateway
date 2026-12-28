import {
  WORKFLOW_PLACEHOLDER_TAGS,
  replaceSpans,
  type SensitiveSpan,
  type WorkflowPlaceholderTag,
} from './workflow-detectors';

/**
 * Reversible masking. A guardrail replaces each sensitive value with a
 * placeholder (`[EMAIL_1]`) before the request leaves for a provider, and the
 * Restore step puts the values back in the answer.
 *
 * The vault that links the two lives in memory for the time of one request. A
 * value gets its number in the order it first appears, and the caller sends
 * the whole conversation again on every turn, so the same value keeps the same
 * placeholder from one turn to the next without anything being stored.
 */
export interface MaskVault {
  byValue: Map<string, string>;
  byPlaceholder: Map<string, string>;
  counters: Map<WorkflowPlaceholderTag, number>;
}

export function createMaskVault(): MaskVault {
  return { byValue: new Map(), byPlaceholder: new Map(), counters: new Map() };
}

/** Two spellings of one value share a placeholder: case and spacing do not count. */
function vaultKey(tag: WorkflowPlaceholderTag, value: string): string {
  return `${tag}:${value.trim().replace(/\s+/g, ' ').toLowerCase()}`;
}

/** The placeholder of a value, created on first sight. */
export function placeholderFor(
  vault: MaskVault,
  tag: WorkflowPlaceholderTag,
  value: string,
): string {
  const key = vaultKey(tag, value);
  const known = vault.byValue.get(key);
  if (known) return known;
  const index = (vault.counters.get(tag) ?? 0) + 1;
  vault.counters.set(tag, index);
  const placeholder = `[${tag}_${index}]`;
  vault.byValue.set(key, placeholder);
  vault.byPlaceholder.set(placeholder, value);
  return placeholder;
}

/** The label that replaces a value removed for good: `[EMAIL]`. */
export function redactionLabel(tag: WorkflowPlaceholderTag): string {
  return `[${tag}]`;
}

/** Replaces each span with its placeholder, remembered in the vault. */
export function maskSpans(text: string, spans: readonly SensitiveSpan[], vault: MaskVault): string {
  return replaceSpans(text, spans, (span) => placeholderFor(vault, span.tag, span.value));
}

/** Replaces each span with its label. Nothing is remembered. */
export function redactSpans(text: string, spans: readonly SensitiveSpan[]): string {
  return replaceSpans(text, spans, (span) => redactionLabel(span.tag));
}

const TAGS = WORKFLOW_PLACEHOLDER_TAGS.join('|');
const PLACEHOLDER_RE = new RegExp(`\\[(?:${TAGS})_\\d{1,4}\\]`, 'g');
/** The start of something that may still become a placeholder: `[`, `[EMA`, `[EMAIL_`, `[EMAIL_1`. */
const PARTIAL_PLACEHOLDER_RE = /^\[[A-Z]{0,8}(?:_\d{0,4})?$/;

export interface RestoreResult {
  text: string;
  /** Placeholders turned back into their value. */
  count: number;
}

/** How a restored value is written into its surroundings; plain text needs nothing. */
export type RestoreEncoding = (value: string) => string;

/** For text that is itself JSON (the arguments of a tool call): escapes quotes and line breaks. */
export const jsonStringEncoding: RestoreEncoding = (value) => JSON.stringify(value).slice(1, -1);

/** Puts the values of the vault back wherever their placeholder appears. */
export function restoreText(
  text: string,
  vault: MaskVault,
  encode?: RestoreEncoding,
): RestoreResult {
  if (vault.byPlaceholder.size === 0 || !text.includes('[')) return { text, count: 0 };
  let count = 0;
  const restored = text.replace(PLACEHOLDER_RE, (placeholder) => {
    const value = vault.byPlaceholder.get(placeholder);
    if (value === undefined) return placeholder;
    count += 1;
    return encode ? encode(value) : value;
  });
  return { text: restored, count };
}

/** Index from which the text may be the beginning of a placeholder, or -1. */
function partialPlaceholderStart(text: string): number {
  const open = text.lastIndexOf('[');
  if (open === -1) return -1;
  return PARTIAL_PLACEHOLDER_RE.test(text.slice(open)) ? open : -1;
}

export interface StreamRestorer {
  /** Feeds the next piece of text; returns what can be sent on now. */
  push(text: string): string;
  /** What was still held back when the text ended. */
  flush(): string;
  /** Placeholders restored so far. */
  count(): number;
}

/**
 * Restores a text that arrives in pieces. A placeholder can be cut anywhere
 * (`[EMA` then `IL_1]`), so the end of a piece is held back while it may still
 * be the start of one, and sent with the next piece.
 */
export function createStreamRestorer(vault: MaskVault, encode?: RestoreEncoding): StreamRestorer {
  let held = '';
  let total = 0;
  const restore = (text: string): string => {
    const result = restoreText(text, vault, encode);
    total += result.count;
    return result.text;
  };
  return {
    push(text) {
      const buffer = held + text;
      const cut = partialPlaceholderStart(buffer);
      if (cut === -1) {
        held = '';
        return restore(buffer);
      }
      held = buffer.slice(cut);
      return restore(buffer.slice(0, cut));
    },
    flush() {
      const rest = held;
      held = '';
      return rest === '' ? '' : restore(rest);
    },
    count: () => total,
  };
}
