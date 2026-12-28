/**
 * Built-in detectors of a workflow guardrail: patterns that find sensitive
 * values in text without calling anything. Every pattern has bounded
 * repetitions, so the time it takes grows with the text and nothing else.
 *
 * They are best effort by nature: a pattern knows the shape of an email or a
 * card number, not what a name is. Names go in the guardrail's own list, or
 * to its detection model.
 */
export const WORKFLOW_DETECTORS = [
  'email',
  'phone',
  'credit_card',
  'iban',
  'ssn',
  'ip_address',
  'secret',
] as const;
export type WorkflowDetectorId = (typeof WORKFLOW_DETECTORS)[number];

/** Tags a placeholder can carry: `[EMAIL_1]`, `[PERSON_2]`. */
export const WORKFLOW_PLACEHOLDER_TAGS = [
  'EMAIL',
  'PHONE',
  'CARD',
  'IBAN',
  'SSN',
  'IP',
  'SECRET',
  'NAME',
  'PERSON',
  'ORG',
  'ADDRESS',
  'LOCATION',
  'ID',
  'DATA',
] as const;
export type WorkflowPlaceholderTag = (typeof WORKFLOW_PLACEHOLDER_TAGS)[number];

export interface WorkflowDetectorDef {
  id: WorkflowDetectorId;
  label: string;
  hint: string;
  tag: WorkflowPlaceholderTag;
}

export const WORKFLOW_DETECTOR_DEFS: Record<WorkflowDetectorId, WorkflowDetectorDef> = {
  email: { id: 'email', label: 'Email addresses', hint: 'jane@acme.com', tag: 'EMAIL' },
  phone: { id: 'phone', label: 'Phone numbers', hint: '+33 6 12 34 56 78', tag: 'PHONE' },
  credit_card: {
    id: 'credit_card',
    label: 'Card numbers',
    hint: '4111 1111 1111 1111',
    tag: 'CARD',
  },
  iban: { id: 'iban', label: 'Bank accounts (IBAN)', hint: 'FR76 3000 6000 …', tag: 'IBAN' },
  ssn: { id: 'ssn', label: 'US Social Security numbers', hint: '078-05-1120', tag: 'SSN' },
  ip_address: { id: 'ip_address', label: 'IP addresses', hint: '203.0.113.42', tag: 'IP' },
  secret: {
    id: 'secret',
    label: 'API keys and tokens',
    hint: 'sk-…, ghp_…, private keys',
    tag: 'SECRET',
  },
};

/** One sensitive value found in a text. */
export interface SensitiveSpan {
  start: number;
  end: number;
  tag: WorkflowPlaceholderTag;
  value: string;
}

const EMAIL_RE = /[A-Za-z0-9._%+-]{1,64}@[A-Za-z0-9-]{1,63}(?:\.[A-Za-z0-9-]{1,63}){1,8}/g;
const CARD_RE = /(?<![\w-])\d(?:[ -]?\d){12,18}(?![\w-])/g;
const IBAN_RE =
  /(?<![A-Za-z0-9])[A-Za-z]{2}\d{2}(?: ?[A-Za-z0-9]{4}){2,7}(?: ?[A-Za-z0-9]{1,3})?(?![A-Za-z0-9])/g;
const SSN_RE = /(?<![\w-])(?!000|666|9\d\d)\d{3}-(?!00)\d{2}-(?!0000)\d{4}(?![\w-])/g;
const IP_RE =
  /(?<![\w.])(?:(?:25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)\.){3}(?:25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)(?![\w.])/g;
const PHONE_RE =
  /(?<![\w+.])(?:\+\d{1,3}[ .-]?)?(?:\(\d{1,4}\)[ .-]?)?\d{1,4}(?:[ .-]?\d{2,4}){2,5}(?![\w.])/g;
const SECRET_RES: readonly RegExp[] = [
  /-----BEGIN [A-Z ]{0,30}PRIVATE KEY-----[\s\S]{0,8000}?-----END [A-Z ]{0,30}PRIVATE KEY-----/g,
  /\beyJ[A-Za-z0-9_-]{10,2000}\.eyJ[A-Za-z0-9_-]{10,4000}\.[A-Za-z0-9_-]{10,1000}/g,
  /\bsk-[A-Za-z0-9_-]{20,200}/g,
  /\bmnfst_[A-Za-z0-9_-]{16,200}/g,
  /\bgh[pousr]_[A-Za-z0-9]{30,255}/g,
  /\bgithub_pat_[A-Za-z0-9_]{40,255}/g,
  /\bAKIA[0-9A-Z]{16}\b/g,
  /\bAIza[0-9A-Za-z_-]{35}/g,
  /\bxox[abprs]-[A-Za-z0-9-]{10,200}/g,
];

function digitsOf(value: string): string {
  return value.replace(/\D/g, '');
}

/** Luhn checksum, the one every payment card number satisfies. */
export function passesLuhn(value: string): boolean {
  const digits = digitsOf(value);
  if (digits.length < 13 || digits.length > 19) return false;
  let sum = 0;
  for (let i = 0; i < digits.length; i++) {
    let digit = Number(digits[digits.length - 1 - i]);
    if (i % 2 === 1) {
      digit *= 2;
      if (digit > 9) digit -= 9;
    }
    sum += digit;
  }
  return sum % 10 === 0;
}

/** ISO 13616 check: the rearranged IBAN, read as a number, leaves 1 modulo 97. */
export function isValidIban(value: string): boolean {
  const compact = value.replace(/\s/g, '').toUpperCase();
  if (compact.length < 15 || compact.length > 34) return false;
  const rearranged = compact.slice(4) + compact.slice(0, 4);
  let remainder = 0;
  for (const char of rearranged) {
    const code = char >= 'A' && char <= 'Z' ? String(char.charCodeAt(0) - 55) : char;
    for (const digit of code) remainder = (remainder * 10 + Number(digit)) % 97;
  }
  return remainder === 1;
}

/** Shapes a run of digits can have that are not a phone number: dates, dotted quads. */
const NOT_A_PHONE: readonly RegExp[] = [
  /^\d{4}[-.]\d{2}[-.]\d{2}/,
  /^\d{1,2}[-.]\d{1,2}[-.]\d{4}/,
  /^\d{1,3}(?:\.\d{1,3}){3}$/,
];

/**
 * A run of digits is a phone number when it is written like one: with a `+`
 * country code, with the `0` of a national number, or as ten digits with
 * separators. A bare `1735689600` (a timestamp, an id) is left alone.
 */
function looksLikePhone(value: string): boolean {
  const digits = digitsOf(value);
  if (digits.length < 8 || digits.length > 15) return false;
  if (value.startsWith('+')) return true;
  if (NOT_A_PHONE.some((shape) => shape.test(value))) return false;
  if (value.startsWith('0')) return digits.length >= 9;
  const northAmerican = digits.length === 10 || (digits.length === 11 && digits.startsWith('1'));
  return northAmerican && /[ .()-]/.test(value);
}

/**
 * A pattern can run past the value into what follows it ("... 1111 12/27").
 * Drops trailing groups until the checksum holds; null when it never does.
 */
function trimUntilValid(value: string, isValid: (candidate: string) => boolean): string | null {
  let candidate = value;
  while (candidate !== '') {
    if (isValid(candidate)) return candidate;
    const cut = Math.max(candidate.lastIndexOf(' '), candidate.lastIndexOf('-'));
    if (cut <= 0) return null;
    candidate = candidate.slice(0, cut);
  }
  return null;
}

interface PatternDetector {
  tag: WorkflowPlaceholderTag;
  patterns: readonly RegExp[];
  /** The part of a match that really is a value, or null when none of it is. */
  refine?: (value: string) => string | null;
}

/** In priority order: when two detectors claim the same text, the first one keeps it. */
const PATTERN_DETECTORS: Record<WorkflowDetectorId, PatternDetector> = {
  secret: { tag: 'SECRET', patterns: SECRET_RES },
  email: { tag: 'EMAIL', patterns: [EMAIL_RE] },
  iban: { tag: 'IBAN', patterns: [IBAN_RE], refine: (v) => trimUntilValid(v, isValidIban) },
  credit_card: { tag: 'CARD', patterns: [CARD_RE], refine: (v) => trimUntilValid(v, passesLuhn) },
  ssn: { tag: 'SSN', patterns: [SSN_RE] },
  ip_address: { tag: 'IP', patterns: [IP_RE] },
  phone: { tag: 'PHONE', patterns: [PHONE_RE], refine: (v) => (looksLikePhone(v) ? v : null) },
};
const DETECTOR_PRIORITY = Object.keys(PATTERN_DETECTORS) as WorkflowDetectorId[];

/** A value to find as it is written, whatever its shape: a listed name, a value a model found. */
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
  refine: PatternDetector['refine'],
  into: SensitiveSpan[],
): void {
  for (const match of text.matchAll(pattern)) {
    const value = refine ? refine(match[0]) : match[0];
    if (value === null) continue;
    into.push({ start: match.index, end: match.index + value.length, tag, value });
  }
}

/** Drops a span that overlaps one found earlier; candidates arrive in priority order. */
function withoutOverlaps(candidates: SensitiveSpan[]): SensitiveSpan[] {
  const kept: SensitiveSpan[] = [];
  for (const span of candidates) {
    if (kept.some((other) => span.start < other.end && other.start < span.end)) continue;
    kept.push(span);
  }
  return kept.sort((a, b) => a.start - b.start);
}

export interface FindSensitiveOptions {
  detectors: readonly WorkflowDetectorId[];
  /** Listed names and values a model found. Longer ones are matched first. */
  known?: readonly KnownValue[];
}

export type SensitiveFinder = (text: string) => SensitiveSpan[];

/**
 * A finder for one set of detectors and known values, built once and used on
 * every text of a request: every sensitive value, in reading order, no overlaps.
 */
export function createSensitiveFinder(options: FindSensitiveOptions): SensitiveFinder {
  const known = [...(options.known ?? [])]
    .sort((a, b) => b.value.length - a.value.length)
    .map((entry) => ({ tag: entry.tag, pattern: knownValuePattern(entry.value) }));
  const detectors = DETECTOR_PRIORITY.filter((id) => options.detectors.includes(id)).map(
    (id) => PATTERN_DETECTORS[id],
  );
  return (text) => {
    if (text === '') return [];
    const candidates: SensitiveSpan[] = [];
    for (const entry of known) {
      if (entry.pattern) collect(text, entry.pattern, entry.tag, undefined, candidates);
    }
    for (const detector of detectors) {
      for (const pattern of detector.patterns) {
        collect(text, pattern, detector.tag, detector.refine, candidates);
      }
    }
    return withoutOverlaps(candidates);
  };
}

export function findSensitiveSpans(text: string, options: FindSensitiveOptions): SensitiveSpan[] {
  return createSensitiveFinder(options)(text);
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
