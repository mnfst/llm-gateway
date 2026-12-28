import { AGENT_PLATFORMS } from './agent-type';

/**
 * Tags on keys (Spec 01). A key carries free `name: value` pairs, set only by
 * whoever manages the key, and every request stores the tags its key carried
 * when it passed. A request cannot add or change tags: the key alone decides
 * which tags, and so which budgets, its traffic counts against.
 */

export const TAG_NAME_PATTERN = /^[a-z0-9][a-z0-9_-]{0,39}$/;
export const TAG_NAME_MAX_LENGTH = 40;
export const TAG_VALUE_MAX_LENGTH = 100;
/**
 * A technical ceiling, not a product limit: a key's tags are copied onto every
 * request it makes, so a scripted write of thousands of tags would bloat the
 * request tables.
 */
export const MAX_TAGS_PER_KEY = 100;
/** GET /api/v1/tags lists at most this many values per name, most recently seen first (LEAD-D8). */
export const MAX_LISTED_TAG_VALUES = 100;
export const SUGGESTED_TAG_NAMES = ['user', 'project', 'client', 'team'] as const;
/**
 * Names refused whatever the surface (LEAD-D9): they collide with JavaScript
 * object internals, and Nest's ValidationPipe strips them from JSON bodies.
 */
export const RESERVED_TAG_NAMES = ['constructor', 'prototype', '__proto__'] as const;

/**
 * Analytics (S4, C9). A URL carries a tag filter as `tag.<name>=<value>`;
 * the API query parser gathers them into `tag_filters`, and `group_by` is
 * `key` or `tag.<name>`.
 */
export const TAG_FILTER_PARAM_PREFIX = 'tag.';
/** At most this many tag names in one analytics filter; they combine with AND. */
export const MAX_TAG_FILTERS = 20;
/**
 * The Platform filter travels with the tag filters, under a key no tag name
 * can take (a name starts with a letter or a digit), so every analytics query
 * that takes tag filters takes it too. Its values are platform ids, kept when
 * the request's key has one of them; in a URL it is `platform=<id>`, repeated.
 */
export const PLATFORM_FILTER_KEY = '@platform';
export const PLATFORM_FILTER_PARAM = 'platform';
/** At most this many values of one tag name in a filter; they combine with OR. */
export const MAX_TAG_FILTER_VALUES = 20;

/**
 * An analytics tag filter: each name keeps the requests carrying one of its
 * values (OR), and the names combine with AND. One value is a plain string, so
 * a single-value filter keeps its former shape: `{ project: 'website' }`.
 */
export type TagFilters = Record<string, string | string[]>;

/** The values of one filter name, whatever its shape. */
export function tagFilterValues(value: string | readonly string[] | undefined): string[] {
  if (value === undefined) return [];
  return typeof value === 'string' ? [value] : [...value];
}
/** The series key of the requests that carry no value for the grouped name. */
export const NO_TAG_SERIES_KEY = '__none__';
/**
 * A tag group-by returns at most this many value series (the largest over the
 * range), plus `__none__`; the other values add up in {@link OTHER_TAG_SERIES_KEY}.
 */
export const MAX_TAG_SERIES = 20;
/** The series key of the values beyond {@link MAX_TAG_SERIES}, summed. */
export const OTHER_TAG_SERIES_KEY = '__other__';
/**
 * Prefix of every tag-value series key of a tag group-by. A value is free
 * text, so used bare it could be "hour" or "date" (a chart row's bucket
 * column), "__proto__" (dropped by a plain object) or "__none__" itself (merged
 * with the no-tag series). Prefixed, a value never collides with either.
 */
export const TAG_SERIES_VALUE_PREFIX = 'v:';

/** The tag value a series key stands for, or null for the no-tag series and any other key. */
export function tagSeriesValue(key: string): string | null {
  return key.startsWith(TAG_SERIES_VALUE_PREFIX) ? key.slice(TAG_SERIES_VALUE_PREFIX.length) : null;
}
/**
 * `group_by` of the grouped analytics endpoints: `key`, `platform`, or
 * `tag.<name>` (a reserved name is refused, as it is in a filter).
 */
export const PLATFORM_GROUP_BY = 'platform';
export const ANALYTICS_GROUP_BY_PATTERN =
  /^(key|platform|tag\.(?!(?:constructor|prototype)$)[a-z0-9][a-z0-9_-]{0,39})$/;

export type Tags = Record<string, string>;

/** C0 controls, DEL and the C1 controls U+0080 to U+009F (Unicode category Cc). */
const CONTROL_CHARACTER = /[\u0000-\u001f\u007f-\u009f]/;
/**
 * A UTF-16 surrogate without its pair. JavaScript strings may hold one, but
 * PostgreSQL's jsonb refuses it, so it must fail validation rather than the write.
 */
const LONE_SURROGATE = /[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/;
/**
 * A character that prints as nothing, or as a line break: the format
 * characters (Unicode category Cf: zero-width space, zero-width joiner, bidi
 * overrides, the BOM), the Hangul fillers (category Lo, but blank), and the
 * line and paragraph separators. Two values that differ only by one would
 * print alike and split spend. Refusing the zero-width joiner also refuses an
 * emoji built with it (a family emoji); that is accepted. The zero-width
 * non-joiner (U+200C) is allowed on purpose: Persian and several Indic
 * scripts need it to spell words correctly.
 */
const INVISIBLE_CHARACTER = /(?!\u200c)[\p{Cf}\u115f\u1160\u2028\u2029\u3164\uffa0]/u;
/** Any space character (Unicode category Zs), folded to a plain space. */
const SPACE_CHARACTER = /\p{Zs}/gu;

/**
 * The one spelling a tag value is stored, filtered and compared in: Unicode
 * NFC (so a precomposed "é" and "e" + combining accent are the same value),
 * every space character (no-break space included) folded to a plain space,
 * then trimmed.
 */
export function normalizeTagValue(value: string): string {
  return value.normalize('NFC').replace(SPACE_CHARACTER, ' ').trim();
}

function toSentence(clause: string): string {
  return `${clause.charAt(0).toUpperCase()}${clause.slice(1)}.`;
}

function tagNameClause(name: unknown): string | null {
  if (typeof name !== 'string') return 'a tag name must be a string';
  if (name.length === 0) return 'a tag name is empty';
  if ((RESERVED_TAG_NAMES as readonly string[]).includes(name)) {
    return `the tag name "${name}" is reserved`;
  }
  if (/\s/.test(name)) return `the tag name "${name}" contains a space`;
  if (name !== name.toLowerCase()) {
    return `the tag name "${name}" has uppercase letters, use lowercase`;
  }
  if (name.length > TAG_NAME_MAX_LENGTH) {
    return `the tag name "${name}" is longer than ${TAG_NAME_MAX_LENGTH} characters`;
  }
  if (!TAG_NAME_PATTERN.test(name)) {
    return `the tag name "${name}" can only use lowercase letters, digits, "-" and "_", and must start with a letter or a digit`;
  }
  return null;
}

function tagValueClause(value: unknown, name?: string): string | null {
  const subject = name === undefined ? 'the tag value' : `the value of "${name}"`;
  if (typeof value !== 'string') return `${subject} must be a string`;
  // Checked before trimming: trim() strips a control character at either edge,
  // so "\nfoo" would otherwise pass and be stored with its newline.
  if (CONTROL_CHARACTER.test(value)) return `${subject} contains a control character`;
  if (LONE_SURROGATE.test(value)) return `${subject} contains an invalid character`;
  if (INVISIBLE_CHARACTER.test(value)) return `${subject} contains an invisible character`;
  const normalized = normalizeTagValue(value);
  if (normalized.length === 0) return `${subject} is empty`;
  if (normalized.length > TAG_VALUE_MAX_LENGTH) {
    return `${subject} is longer than ${TAG_VALUE_MAX_LENGTH} characters`;
  }
  // "." and ".." cannot be a URL path segment: a tag page or a limit on such
  // a value could never be reached.
  if (normalized === '.' || normalized === '..') return `${subject} cannot be "." or ".."`;
  if (normalized.includes(',')) return `${subject} contains a comma`;
  if (normalized.includes('=')) return `${subject} contains an equals sign`;
  return null;
}

/** Null when `name` is a valid tag name, or a sentence that says what is wrong. */
export function validateTagName(name: unknown): string | null {
  const clause = tagNameClause(name);
  return clause === null ? null : toSentence(clause);
}

/** Null when `value` is a valid tag value, or a sentence that says what is wrong. */
export function validateTagValue(value: unknown, name?: string): string | null {
  const clause = tagValueClause(value, name);
  return clause === null ? null : toSentence(clause);
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * Null when `tags` is a valid tag map of at most `max` pairs, or a sentence
 * that names the first problem.
 */
export function validateTags(tags: unknown, max: number = MAX_TAGS_PER_KEY): string | null {
  if (!isPlainObject(tags)) return 'Tags must be an object of name: value pairs.';
  const names = Object.keys(tags);
  if (names.length > max) {
    return `A key holds at most ${max} tags, and this one would hold ${names.length}.`;
  }
  for (const name of names) {
    const nameError = validateTagName(name);
    if (nameError) return nameError;
    const valueError = validateTagValue(tags[name], name);
    if (valueError) return valueError;
  }
  return null;
}

/**
 * Null when `filters` is a valid analytics tag filter of at most `max` names,
 * or a sentence that names the first problem. Values are compared normalized,
 * as they are stored: pass the filter through {@link trimTagFilters} before use.
 */
export function validateTagFilters(filters: unknown, max: number = MAX_TAG_FILTERS): string | null {
  if (!isPlainObject(filters)) return 'Tag filters must be an object of name: value pairs.';
  const names = Object.keys(filters);
  const tagCount = tagFilterNameCount(filters);
  if (tagCount > max) {
    return `A filter holds at most ${max} tags, and this one holds ${tagCount}.`;
  }
  for (const name of names) {
    const raw = filters[name];
    if (name === PLATFORM_FILTER_KEY) {
      const platformError = platformFilterError(raw);
      if (platformError) return platformError;
      continue;
    }
    const nameError = validateTagName(name);
    if (nameError) return nameError;
    // Several values of one name (`tag.project=a&tag.project=b`) combine with OR.
    const values = Array.isArray(raw) ? raw : [raw];
    if (values.length === 0) return `The filter on "${name}" has no value.`;
    if (values.length > MAX_TAG_FILTER_VALUES) {
      return `A filter holds at most ${MAX_TAG_FILTER_VALUES} values of "${name}", and this one holds ${values.length}.`;
    }
    for (const value of values) {
      const valueClause = tagValueClause(value, name);
      if (valueClause) return toSentence(valueClause);
    }
    if (new Set(values.map((value) => normalizeTagValue(value as string))).size !== values.length) {
      return `The filter on "${name}" lists the same value twice.`;
    }
  }
  return null;
}

/** How many tag names a filter holds: the platform is not a tag and does not count. */
export function tagFilterNameCount(filters: object): number {
  return Object.keys(filters).filter((name) => name !== PLATFORM_FILTER_KEY).length;
}

function platformFilterError(raw: unknown): string | null {
  const values = Array.isArray(raw) ? raw : [raw];
  if (values.length === 0) return 'The platform filter has no value.';
  for (const value of values) {
    if (typeof value !== 'string' || !(AGENT_PLATFORMS as readonly string[]).includes(value)) {
      return `Unknown platform: ${String(value)}.`;
    }
  }
  if (new Set(values).size !== values.length)
    return 'The platform filter lists the same platform twice.';
  return null;
}

/**
 * Every value in its stored spelling ({@link normalizeTagValue}). Names are
 * left as they are: validation refuses bad ones.
 */
export function trimTagValues(tags: Tags): Tags {
  return Object.fromEntries(
    Object.entries(tags).map(([name, value]) => [name, normalizeTagValue(value)]),
  );
}

/** A tag filter with every value normalized, the form tags are stored in. */
export function trimTagFilters(filters: TagFilters): TagFilters {
  return Object.fromEntries(
    Object.entries(filters).map(([name, value]) => [
      name,
      typeof value === 'string' ? normalizeTagValue(value) : value.map(normalizeTagValue),
    ]),
  );
}

/** "name: value", the one way screens, error messages and emails print a tag. */
export function formatTag(name: string, value: string): string {
  return `${name}: ${value}`;
}

/** True when both maps hold the same names with the same values, in any order. */
export function sameTags(a: Tags, b: Tags): boolean {
  const names = Object.keys(a);
  return (
    names.length === Object.keys(b).length &&
    names.every((name) => Object.prototype.hasOwnProperty.call(b, name) && a[name] === b[name])
  );
}
