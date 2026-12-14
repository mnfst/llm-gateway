import { CliError } from './errors';

/**
 * Label rules (C1, C2), copied from manifest-shared/src/labels.ts: the
 * published CLI ships without manifest-shared, and labels.spec.ts pins this
 * copy to the shared one. The API validates again, so a drift can only make
 * the CLI refuse earlier, never store a bad label.
 */
export const LABEL_NAME_PATTERN = /^[a-z0-9][a-z0-9_-]{0,39}$/;
export const LABEL_VALUE_MAX_LENGTH = 100;
export const MAX_LABELS_PER_KEY = 10;
/** Names refused on every surface (LEAD-D9): they collide with JavaScript object internals. */
export const RESERVED_LABEL_NAMES: readonly string[] = ['constructor', 'prototype', '__proto__'];

export type Labels = Record<string, string>;
export type AllowedLabels = Record<string, string[]>;

// C0 controls, DEL and the C1 controls U+0080-U+009F, like manifest-shared.
const CONTROL_CHARACTER = /[\u0000-\u001f\u007f-\u009f]/;

/** Null when the name is valid, or a sentence that says what is wrong. */
export function labelNameError(name: string): string | null {
  if (name.length === 0) return 'A label name is empty.';
  if (RESERVED_LABEL_NAMES.includes(name)) return `The label name "${name}" is reserved.`;
  if (/\s/.test(name)) return `The label name "${name}" contains a space.`;
  if (name !== name.toLowerCase()) {
    return `The label name "${name}" has uppercase letters, use lowercase.`;
  }
  if (!LABEL_NAME_PATTERN.test(name)) {
    return `The label name "${name}" can only use lowercase letters, digits, "-" and "_", start with a letter or a digit, and hold 40 characters at most.`;
  }
  return null;
}

/** Null when the value is valid, or a sentence that says what is wrong. */
export function labelValueError(name: string, value: string): string | null {
  // Checked before trimming, like manifest-shared: trim() would drop an edge newline.
  if (CONTROL_CHARACTER.test(value)) return `The value of "${name}" contains a control character.`;
  const trimmed = value.trim();
  if (trimmed.length === 0) return `The value of "${name}" is empty.`;
  if (trimmed.length > LABEL_VALUE_MAX_LENGTH) {
    return `The value of "${name}" is longer than ${LABEL_VALUE_MAX_LENGTH} characters.`;
  }
  if (trimmed.includes(',')) return `The value of "${name}" contains a comma.`;
  if (trimmed.includes('=')) return `The value of "${name}" contains an equals sign.`;
  return null;
}

function invalid(flag: string, message: string): CliError {
  return new CliError(
    'invalid_label',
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
  // is refused rather than trimmed away. The value sent is trimmed.
  const rawValue = raw.slice(separator + 1);
  const error = labelNameError(name) ?? labelValueError(name, rawValue);
  if (error) throw invalid(flag, error);
  return { name, value: rawValue.trim() };
}

/** Repeated `--label name=value` flags as a label map. A name given twice is an error. */
export function parseLabelFlags(raws: readonly string[] | undefined): Labels {
  const labels: Labels = {};
  for (const raw of raws ?? []) {
    const { name, value } = parsePair('label', raw);
    if (Object.prototype.hasOwnProperty.call(labels, name)) {
      throw invalid('label', `The label name "${name}" is given twice.`);
    }
    labels[name] = value;
  }
  return labels;
}

/** Repeated `--unset-label name` flags, each a valid label name. */
export function parseUnsetLabelFlags(raws: readonly string[] | undefined): string[] {
  return (raws ?? []).map((raw) => {
    const name = raw.trim();
    const error = labelNameError(name);
    if (error) {
      throw new CliError(
        'invalid_label',
        error,
        '--unset-label takes a label name, for example team',
      );
    }
    return name;
  });
}

/** Repeated `--allow-label name=value1,value2` flags as a restriction map. */
export function parseAllowLabelFlags(raws: readonly string[] | undefined): AllowedLabels {
  const allowed: AllowedLabels = {};
  for (const raw of raws ?? []) {
    const separator = raw.indexOf('=');
    if (separator === -1) {
      throw new CliError(
        'invalid_label',
        `--allow-label ${raw} has no "=" between name and values.`,
        '--allow-label takes name=value1,value2, for example project=demo,other',
      );
    }
    const name = raw.slice(0, separator).trim();
    const rawValues = raw.slice(separator + 1).split(',');
    const error =
      labelNameError(name) ??
      rawValues.map((value) => labelValueError(name, value)).find((e) => e !== null) ??
      null;
    const values = rawValues.map((value) => value.trim());
    if (error) {
      throw new CliError(
        'invalid_label',
        error,
        '--allow-label takes name=value1,value2, for example project=demo,other',
      );
    }
    if (Object.prototype.hasOwnProperty.call(allowed, name)) {
      throw new CliError('invalid_label', `--allow-label names "${name}" twice.`);
    }
    allowed[name] = values;
  }
  return allowed;
}

/** The count rule of C2, checked before any network call. */
export function assertLabelCount(labels: Labels): void {
  const count = Object.keys(labels).length;
  if (count > MAX_LABELS_PER_KEY) {
    throw new CliError(
      'invalid_label',
      `A key holds at most ${MAX_LABELS_PER_KEY} labels, and this one would hold ${count}.`,
    );
  }
}

/**
 * "name: value", sorted by name and joined by ", ": the LABELS column of
 * `mnfst agent list`. The API returns a key's labels in database order, which
 * the reader cannot predict, so the names are sorted.
 */
export function formatLabels(labels: unknown): string {
  if (typeof labels !== 'object' || labels === null || Array.isArray(labels)) return '';
  return Object.entries(labels as Record<string, unknown>)
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([name, value]) => `${name}: ${String(value)}`)
    .join(', ');
}
