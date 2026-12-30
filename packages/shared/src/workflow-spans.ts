/**
 * Values in a text that a connected guardrail reported (Presidio and the
 * like). The gateway detects nothing itself: it only locates what a service
 * found, so it can mask it, remove it, and put it back in the answer.
 */

/** Tags a placeholder can carry: `[EMAIL_1]`, `[PERSON_2]`. */
export const WORKFLOW_PLACEHOLDER_TAGS = [
  'EMAIL',
  'PHONE',
  'CARD',
  'IBAN',
  'SSN',
  'IP',
  'PERSON',
  'ORG',
  'LOCATION',
  'ID',
  'DATA',
] as const;
export type WorkflowPlaceholderTag = (typeof WORKFLOW_PLACEHOLDER_TAGS)[number];

/** One sensitive value located in a text. */
export interface SensitiveSpan {
  start: number;
  end: number;
  tag: WorkflowPlaceholderTag;
  value: string;
}

/** A value a connected service found, to locate as it is written. */
export interface KnownValue {
  tag: WorkflowPlaceholderTag;
  value: string;
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/** Scripts written without a space between words: a word has no edge there. */
const UNSPACED =
  '\\p{Script=Han}\\p{Script=Hiragana}\\p{Script=Katakana}\\p{Script=Hangul}\\p{Script=Thai}';
const UNSPACED_CHAR = new RegExp(`[${UNSPACED}]`, 'u');
/** A letter or a digit that makes the value next to it part of a longer word. */
const WORD_CHAR = `(?![${UNSPACED}])[\\p{L}\\p{N}]`;

/**
 * Case-insensitive occurrences of one known value, as a whole word. Chinese,
 * Japanese, Korean and Thai put no space between words: a value written in
 * one of them, or next to one of their characters, matches wherever it is.
 */
function knownValuePattern(value: string): RegExp | null {
  const trimmed = value.trim();
  if (trimmed.length < 2) return null;
  const chars = [...trimmed];
  const body = escapeRegExp(trimmed).replace(/\s+/g, '\\s+');
  const before = UNSPACED_CHAR.test(chars[0]!) ? '' : `(?<!${WORD_CHAR})`;
  const after = UNSPACED_CHAR.test(chars[chars.length - 1]!) ? '' : `(?!${WORD_CHAR})`;
  return new RegExp(`${before}${body}${after}`, 'giu');
}

function collect(
  text: string,
  pattern: RegExp,
  tag: WorkflowPlaceholderTag,
  into: SensitiveSpan[],
): void {
  for (const match of text.matchAll(pattern)) {
    into.push({ start: match.index, end: match.index + match[0].length, tag, value: match[0] });
  }
}

/** Drops a span that overlaps one found earlier; candidates arrive longest value first. */
function withoutOverlaps(candidates: SensitiveSpan[]): SensitiveSpan[] {
  const kept: SensitiveSpan[] = [];
  for (const span of candidates) {
    if (kept.some((other) => span.start < other.end && other.start < span.end)) continue;
    kept.push(span);
  }
  return kept.sort((a, b) => a.start - b.start);
}

export type SensitiveFinder = (text: string) => SensitiveSpan[];

/**
 * A finder for the values a connected service reported, built once and used on
 * every text of a request: each place a value is written, in reading order,
 * no overlaps. Longer values are matched first.
 */
export function createValueFinder(known: readonly KnownValue[]): SensitiveFinder {
  const patterns = [...known]
    .sort((a, b) => b.value.length - a.value.length)
    .map((entry) => ({ tag: entry.tag, pattern: knownValuePattern(entry.value) }));
  return (text) => {
    if (text === '') return [];
    const candidates: SensitiveSpan[] = [];
    for (const entry of patterns) {
      if (entry.pattern) collect(text, entry.pattern, entry.tag, candidates);
    }
    return withoutOverlaps(candidates);
  };
}

/** The text with each span replaced by what `replace` returns for it. */
export function replaceSpans(
  text: string,
  spans: readonly SensitiveSpan[],
  replace: (span: SensitiveSpan) => string,
): string {
  if (spans.length === 0) return text;
  let out = '';
  let cursor = 0;
  for (const span of spans) {
    out += text.slice(cursor, span.start) + replace(span);
    cursor = span.end;
  }
  return out + text.slice(cursor);
}
