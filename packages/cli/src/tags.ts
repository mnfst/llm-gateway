import { CliError } from './errors';

/**
 * Tag rules (C1, C2), copied from manifest-shared/src/tags.ts: the
 * published CLI ships without manifest-shared, and tags.spec.ts pins this
 * copy to the shared one. The API validates again, so a drift can only make
 * the CLI refuse earlier, never store a bad tag.
 */
export const TAG_NAME_PATTERN = /^[a-z0-9][a-z0-9_-]{0,39}$/;
export const TAG_VALUE_MAX_LENGTH = 100;
export const MAX_TAGS_PER_KEY = 100;
/** Names refused on every surface (LEAD-D9): they collide with JavaScript object internals. */
export const RESERVED_TAG_NAMES: readonly string[] = ['constructor', 'prototype', '__proto__'];

export type Tags = Record<string, string>;
/** A requests filter: several values of one name match any of them. */
export type TagFilters = Record<string, string[]>;

// C0 controls, DEL and the C1 controls U+0080-U+009F, like manifest-shared.
const CONTROL_CHARACTER = /[\u0000-\u001f\u007f-\u009f]/;
// A UTF-16 surrogate without its pair, which PostgreSQL's jsonb refuses.
const LONE_SURROGATE = /[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/;
// Format characters (Cf: zero-width space, zero-width joiner, bidi overrides),
// the Hangul fillers and the line and paragraph separators, like
// manifest-shared. The zero-width non-joiner (U+200C) is allowed: Persian and
// several Indic scripts need it.
const INVISIBLE_CHARACTER = /(?!\u200c)[\p{Cf}\u115f\u1160\u2028\u2029\u3164\uffa0]/u;

/** The stored spelling of a value, like manifest-shared: NFC, spaces folded, trimmed. */
export function normalizeTagValue(value: string): string {
  return value
    .normalize('NFC')
    .replace(/\p{Zs}/gu, ' ')
    .trim();
}

/** Null when the name is valid, or a sentence that says what is wrong. */
export function tagNameError(name: string): string | null {
  if (name.length === 0) return 'A tag name is empty.';
  if (RESERVED_TAG_NAMES.includes(name)) return `The tag name "${name}" is reserved.`;
  if (/\s/.test(name)) return `The tag name "${name}" contains a space.`;
  if (name !== name.toLowerCase()) {
    return `The tag name "${name}" has uppercase letters, use lowercase.`;
  }
  if (!TAG_NAME_PATTERN.test(name)) {
    return `The tag name "${name}" can only use lowercase letters, digits, "-" and "_", start with a letter or a digit, and hold 40 characters at most.`;
  }
  return null;
}

/** Null when the value is valid, or a sentence that says what is wrong. */
export function tagValueError(name: string, value: string): string | null {
  // Checked before trimming, like manifest-shared: trim() would drop an edge newline.
  if (CONTROL_CHARACTER.test(value)) return `The value of "${name}" contains a control character.`;
  if (LONE_SURROGATE.test(value)) return `The value of "${name}" contains an invalid character.`;
  if (INVISIBLE_CHARACTER.test(value)) {
    return `The value of "${name}" contains an invisible character.`;
  }
  const normalized = normalizeTagValue(value);
  if (normalized.length === 0) return `The value of "${name}" is empty.`;
  if (normalized.length > TAG_VALUE_MAX_LENGTH) {
    return `The value of "${name}" is longer than ${TAG_VALUE_MAX_LENGTH} characters.`;
  }
  if (normalized === '.' || normalized === '..') {
    return `The value of "${name}" cannot be "." or "..".`;
  }
  if (normalized.includes(',')) return `The value of "${name}" contains a comma.`;
  if (normalized.includes('=')) return `The value of "${name}" contains an equals sign.`;
  return null;
}

function invalid(flag: string, message: string): CliError {
  return new CliError(
    'invalid_tag',
    message,
    `--${flag} takes name=value, for example project=weflayr`,
  );
}

/** Split "name=value" on the first "=", validating both halves. */
function parsePair(flag: string, raw: string): { name: string; value: string } {
  const separator = raw.indexOf('=');
  if (separator === -1) throw invalid(flag, `--${flag} ${raw} has no "=" between name and value.`);
  const name = raw.slice(0, separator).trim();
  // Validated before trimming, like manifest-shared: an edge control character
  // is refused rather than trimmed away. The value sent is normalized.
  const rawValue = raw.slice(separator + 1);
  const error = tagNameError(name) ?? tagValueError(name, rawValue);
  if (error) throw invalid(flag, error);
  return { name, value: normalizeTagValue(rawValue) };
}

/** Repeated `--tag name=value` flags as a tag map. A name given twice is an error. */
export function parseTagFlags(raws: readonly string[] | undefined): Tags {
  const tags: Tags = {};
  for (const raw of raws ?? []) {
    const { name, value } = parsePair('tag', raw);
    if (Object.prototype.hasOwnProperty.call(tags, name)) {
      throw invalid('tag', `The tag name "${name}" is given twice.`);
    }
    tags[name] = value;
  }
  return tags;
}

/** The most `--unset-tag` flags one call takes: the bulk endpoint's own cap on `unset`. */
export const MAX_UNSET_TAGS = 20;

/** Repeated `--unset-tag name` flags, each a valid tag name, at most MAX_UNSET_TAGS. */
export function parseUnsetTagFlags(raws: readonly string[] | undefined): string[] {
  if ((raws ?? []).length > MAX_UNSET_TAGS) {
    throw new CliError(
      'invalid_tag',
      `--unset-tag removes at most ${MAX_UNSET_TAGS} tags per call, and ${raws!.length} were given.`,
      'Split the removal over several mnfst agent update calls',
    );
  }
  return (raws ?? []).map((raw) => {
    const name = raw.trim();
    const error = tagNameError(name);
    if (error) {
      throw new CliError('invalid_tag', error, '--unset-tag takes a tag name, for example team');
    }
    return name;
  });
}

/**
 * Repeated `--tag name=value` flags of `requests get` as a filter. A name
 * given several times keeps every value: they match any of them (OR), and
 * different names must all match (AND), as on the dashboard.
 */
export function parseTagFilterFlags(raws: readonly string[] | undefined): TagFilters {
  const filters: TagFilters = {};
  for (const raw of raws ?? []) {
    const { name, value } = parsePair('tag', raw);
    const values = Object.prototype.hasOwnProperty.call(filters, name) ? filters[name]! : [];
    if (values.includes(value)) {
      throw invalid('tag', `The filter ${name}=${value} is given twice.`);
    }
    filters[name] = [...values, value];
  }
  return filters;
}

/** The tag ceiling of a key, checked before any network call. */
export function assertTagCount(tags: Tags): void {
  const count = Object.keys(tags).length;
  if (count > MAX_TAGS_PER_KEY) {
    throw new CliError(
      'invalid_tag',
      `A key holds at most ${MAX_TAGS_PER_KEY} tags, and this one would hold ${count}.`,
    );
  }
}

/**
 * "name: value", sorted by name and joined by ", ": the TAGS column of
 * `mnfst agent list`. The API returns a key's tags in database order, which
 * the reader cannot predict, so the names are sorted.
 */
export function formatTags(tags: unknown): string {
  if (typeof tags !== 'object' || tags === null || Array.isArray(tags)) return '';
  return Object.entries(tags as Record<string, unknown>)
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([name, value]) => `${name}: ${String(value)}`)
    .join(', ');
}
