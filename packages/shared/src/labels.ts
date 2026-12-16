/**
 * Labels on keys (Spec 01). A key carries free `name: value` pairs, a request
 * can add or override them with the `x-manifest-labels` header, and every
 * request stores the labels it carried when it passed.
 *
 * Validation messages come in two shapes: a full sentence for API errors and
 * the dashboard, and a lowercase clause the proxy embeds in the M301 message
 * ("The x-manifest-labels header is invalid: {detail}. …").
 */

export const LABEL_NAME_PATTERN = /^[a-z0-9][a-z0-9_-]{0,39}$/;
export const LABEL_NAME_MAX_LENGTH = 40;
export const LABEL_VALUE_MAX_LENGTH = 100;
export const MAX_LABELS_PER_KEY = 10;
export const MAX_LABELS_PER_HEADER = 10;
/** GET /api/v1/labels lists at most this many values per name, most recently seen first (LEAD-D8). */
export const MAX_LISTED_LABEL_VALUES = 100;
/** Offered first by every label name field. `tool` is the key's tool (S9-D6). */
export const SUGGESTED_LABEL_NAMES = ['tool', 'user', 'project', 'client', 'team'] as const;
export const LABELS_HEADER = 'x-manifest-labels';
/**
 * Names refused whatever the surface (LEAD-D9): they collide with JavaScript
 * object internals, and Nest's ValidationPipe strips them from JSON bodies.
 */
export const RESERVED_LABEL_NAMES = ['constructor', 'prototype', '__proto__'] as const;

/**
 * Analytics (S4, C9). A URL carries a label filter as `label.<name>=<value>`;
 * the API query parser gathers them into `label_filters`, and `group_by` is
 * `key` or `label.<name>`.
 */
export const LABEL_FILTER_PARAM_PREFIX = 'label.';
/** A request carries at most 20 labels (C2), so a filter never needs more pairs. */
export const MAX_LABEL_FILTERS = MAX_LABELS_PER_KEY + MAX_LABELS_PER_HEADER;
/** The series key of the requests that carry no value for the grouped name. */
export const NO_LABEL_SERIES_KEY = '__none__';
/** `group_by` of the grouped analytics endpoints: `key`, or `label.<name>`. */
export const ANALYTICS_GROUP_BY_PATTERN = /^(key|label\.[a-z0-9][a-z0-9_-]{0,39})$/;

export type Labels = Record<string, string>;
export type AllowedLabels = Record<string, string[]>;

export interface LabelsHeaderResult {
  labels?: Labels;
  /** A lowercase clause without a final period, for the M301 message. */
  error?: string;
}

export interface RefusedLabel {
  name: string;
  /** The request's effective value, or null when it carries none. */
  value: string | null;
  allowed: string[];
}

/** C0 controls, DEL and the C1 controls U+0080 to U+009F (Unicode category Cc). */
const CONTROL_CHARACTER = /[\u0000-\u001f\u007f-\u009f]/;

function toSentence(clause: string): string {
  return `${clause.charAt(0).toUpperCase()}${clause.slice(1)}.`;
}

function labelNameClause(name: unknown): string | null {
  if (typeof name !== 'string') return 'a label name must be a string';
  if (name.length === 0) return 'a label name is empty';
  if ((RESERVED_LABEL_NAMES as readonly string[]).includes(name)) {
    return `the label name "${name}" is reserved`;
  }
  if (/\s/.test(name)) return `the label name "${name}" contains a space`;
  if (name !== name.toLowerCase()) {
    return `the label name "${name}" has uppercase letters, use lowercase`;
  }
  if (name.length > LABEL_NAME_MAX_LENGTH) {
    return `the label name "${name}" is longer than ${LABEL_NAME_MAX_LENGTH} characters`;
  }
  if (!LABEL_NAME_PATTERN.test(name)) {
    return `the label name "${name}" can only use lowercase letters, digits, "-" and "_", and must start with a letter or a digit`;
  }
  return null;
}

/**
 * `separatorsAllowed` is true only for a value the proxy percent-decoded from
 * the header: a `%2C` or `%3D` there is the documented way to carry a comma or
 * an equals sign (S2-UT5), while a value typed in the API cannot hold either.
 */
function labelValueClause(value: unknown, name?: string, separatorsAllowed = false): string | null {
  const subject = name === undefined ? 'the label value' : `the value of "${name}"`;
  if (typeof value !== 'string') return `${subject} must be a string`;
  // Checked before trimming: trim() strips a control character at either edge,
  // so a decoded "%0Afoo" would otherwise pass and be stored with its newline.
  if (CONTROL_CHARACTER.test(value)) return `${subject} contains a control character`;
  const trimmed = value.trim();
  if (trimmed.length === 0) return `${subject} is empty`;
  if (trimmed.length > LABEL_VALUE_MAX_LENGTH) {
    return `${subject} is longer than ${LABEL_VALUE_MAX_LENGTH} characters`;
  }
  if (!separatorsAllowed && trimmed.includes(',')) return `${subject} contains a comma`;
  if (!separatorsAllowed && trimmed.includes('=')) return `${subject} contains an equals sign`;
  return null;
}

/** Null when `name` is a valid label name, or a sentence that says what is wrong. */
export function validateLabelName(name: unknown): string | null {
  const clause = labelNameClause(name);
  return clause === null ? null : toSentence(clause);
}

/** Null when `value` is a valid label value, or a sentence that says what is wrong. */
export function validateLabelValue(value: unknown, name?: string): string | null {
  const clause = labelValueClause(value, name);
  return clause === null ? null : toSentence(clause);
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * Null when `labels` is a valid label map of at most `max` pairs, or a sentence
 * that names the first problem.
 */
export function validateLabels(labels: unknown, max: number = MAX_LABELS_PER_KEY): string | null {
  if (!isPlainObject(labels)) return 'Labels must be an object of name: value pairs.';
  const names = Object.keys(labels);
  if (names.length > max) {
    return `A key holds at most ${max} labels, and this one would hold ${names.length}.`;
  }
  for (const name of names) {
    const nameError = validateLabelName(name);
    if (nameError) return nameError;
    const valueError = validateLabelValue(labels[name], name);
    if (valueError) return valueError;
  }
  return null;
}

/**
 * Null when `filters` is a valid analytics label filter of at most `max` pairs,
 * or a sentence that names the first problem. A value may hold a comma or an
 * equals sign: the header stores them when percent-encoded (S2-D1), so a filter
 * must be able to match them.
 */
export function validateLabelFilters(
  filters: unknown,
  max: number = MAX_LABEL_FILTERS,
): string | null {
  if (!isPlainObject(filters)) return 'Label filters must be an object of name: value pairs.';
  const names = Object.keys(filters);
  if (names.length > max) {
    return `A filter holds at most ${max} labels, and this one holds ${names.length}.`;
  }
  for (const name of names) {
    const nameError = validateLabelName(name);
    if (nameError) return nameError;
    const valueClause = labelValueClause(filters[name], name, true);
    if (valueClause) return toSentence(valueClause);
  }
  return null;
}

/**
 * Null when `allowed` maps valid label names to non-empty lists of valid
 * values, or a sentence that names the first problem.
 */
export function validateAllowedLabels(allowed: unknown): string | null {
  if (!isPlainObject(allowed)) {
    return 'Allowed labels must be an object that maps a name to a list of values.';
  }
  for (const [name, values] of Object.entries(allowed)) {
    const nameError = validateLabelName(name);
    if (nameError) return nameError;
    if (!Array.isArray(values) || values.length === 0) {
      return `The allowed values of "${name}" must be a non-empty list.`;
    }
    for (const value of values) {
      const valueError = validateLabelValue(value, name);
      if (valueError) return valueError;
    }
  }
  return null;
}

/** Trims every value. Names are left as they are: validation refuses bad ones. */
export function trimLabelValues(labels: Labels): Labels {
  return Object.fromEntries(Object.entries(labels).map(([name, value]) => [name, value.trim()]));
}

/** Trims every allowed value. */
export function trimAllowedLabelValues(allowed: AllowedLabels): AllowedLabels {
  return Object.fromEntries(
    Object.entries(allowed).map(([name, values]) => [name, values.map((value) => value.trim())]),
  );
}

function decodeLabelValue(raw: string): string | null {
  try {
    return decodeURIComponent(raw);
  } catch {
    return null;
  }
}

/**
 * Parse the `x-manifest-labels` header (C1 to C3). It splits on commas, then
 * on the first "=", trims, percent-decodes the value, trims it again, and refuses the whole
 * header on the first problem: nothing is dropped or rewritten silently.
 *
 * A header sent twice arrives joined with ", " and parses as one list. An
 * absent or blank header carries no labels.
 */
export function parseLabelsHeader(raw: string | string[] | undefined): LabelsHeaderResult {
  if (raw === undefined) return { labels: {} };
  const joined = Array.isArray(raw) ? raw.join(', ') : raw;
  if (joined.trim().length === 0) return { labels: {} };

  const pairs = joined.split(',');
  if (pairs.length > MAX_LABELS_PER_HEADER) {
    return {
      error: `it carries ${pairs.length} labels and the limit is ${MAX_LABELS_PER_HEADER}`,
    };
  }

  const labels: Labels = {};
  for (const pair of pairs) {
    const trimmedPair = pair.trim();
    if (trimmedPair.length === 0) return { error: 'it contains an empty pair' };
    const separator = trimmedPair.indexOf('=');
    if (separator === -1) return { error: `"${trimmedPair}" has no "=" between name and value` };
    const name = trimmedPair.slice(0, separator).trim();
    const rawValue = trimmedPair.slice(separator + 1).trim();
    if (name.length === 0) return { error: `"${trimmedPair}" has no name before "="` };
    const nameError = labelNameClause(name);
    if (nameError) return { error: nameError };
    if (rawValue.includes('=')) {
      return {
        error: `the value of "${name}" contains an equals sign, percent-encode it as %3D`,
      };
    }
    const value = decodeLabelValue(rawValue);
    if (value === null) return { error: `the value of "${name}" is not valid percent-encoding` };
    const valueError = labelValueClause(value, name, true);
    if (valueError) return { error: valueError };
    if (Object.hasOwn(labels, name)) {
      return { error: `the name "${name}" appears twice` };
    }
    // C1 counts 1 to 100 characters after trimming, and stores that: " x " is "x".
    labels[name] = value.trim();
  }
  return { labels };
}

/** Effective labels (C4): the key's labels, overridden name by name by the header's. */
export function mergeLabels(
  keyLabels: Labels | null | undefined,
  headerLabels: Labels | null | undefined,
): Labels {
  return { ...(keyLabels ?? {}), ...(headerLabels ?? {}) };
}

/**
 * The value `labels` holds for `name`, read from its own properties only, so a
 * name such as "constructor" never reads a value inherited from Object.
 */
export function ownLabelValue(labels: Labels | null | undefined, name: string): string | undefined {
  return labels && Object.hasOwn(labels, name) ? labels[name] : undefined;
}

/**
 * C5. Null when the effective labels satisfy every restriction, or the first
 * refused name: its value is missing or not in the allowed list.
 */
export function checkAllowedLabels(
  allowed: AllowedLabels | null | undefined,
  effective: Labels | null | undefined,
): RefusedLabel | null {
  for (const [name, values] of Object.entries(allowed ?? {})) {
    const value = ownLabelValue(effective, name);
    if (value === undefined || !values.includes(value)) {
      return { name, value: value ?? null, allowed: values };
    }
  }
  return null;
}

/**
 * C5 save rule. Null when every label the key carries for a restricted name is
 * in that name's allowed list, or the first label that breaks it.
 */
export function findKeyLabelOutsideAllowed(
  labels: Labels | null | undefined,
  allowed: AllowedLabels | null | undefined,
): RefusedLabel | null {
  for (const [name, values] of Object.entries(allowed ?? {})) {
    const value = ownLabelValue(labels, name);
    if (value !== undefined && !values.includes(value)) {
      return { name, value, allowed: values };
    }
  }
  return null;
}

/** "name: value", the one way screens, error messages and emails print a label. */
export function formatLabel(name: string, value: string): string {
  return `${name}: ${value}`;
}
