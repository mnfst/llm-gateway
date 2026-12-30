/** Helpers that visit the text held in JSON: a field, a whole value, or JSON written as text. */
export type Json = Record<string, unknown>;

export function isObject(value: unknown): value is Json {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function visitField(holder: Json, key: string, visit: (text: string) => string): void {
  const value = holder[key];
  if (typeof value === 'string' && value !== '') holder[key] = visit(value);
}

/** The keys of an object, visited like its values: a caller can write anything in one. */
function visitKeys(value: Json, visit: (text: string) => string): void {
  const renamed = Object.keys(value).map((key): [string, string] => [key, visit(key)]);
  if (renamed.every(([key, seen]) => key === seen)) return;
  const entries = renamed.map(([key, seen]): [string, unknown] => [seen, value[key]]);
  for (const [key] of renamed) delete value[key];
  for (const [key, child] of entries) value[key] = child;
}

/**
 * Every string, number and key inside a JSON value: the arguments a model
 * gave a tool. A number the visitor changes becomes a string.
 */
export function visitDeep(
  holder: Json | unknown[],
  key: string | number,
  visit: (text: string) => string,
): void {
  const slot = holder as Record<string | number, unknown>;
  const value = slot[key];
  if (typeof value === 'string') {
    if (value !== '') slot[key] = visit(value);
  } else if (typeof value === 'number') {
    const written = String(value);
    const seen = visit(written);
    if (seen !== written) slot[key] = seen;
  } else if (Array.isArray(value)) {
    value.forEach((_, index) => visitDeep(value, index, visit));
  } else if (isObject(value)) {
    for (const child of Object.keys(value)) visitDeep(value, child, visit);
    visitKeys(value, visit);
  }
}

/** A string (with the colon behind it when it is a key) or a number of a valid JSON text. */
const JSON_LEAF_RE = /("[^"\\]*(?:\\.[^"\\]*)*")(\s*:)?|-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?/g;

function isJson(text: string): boolean {
  try {
    JSON.parse(text);
    return true;
  } catch {
    return false;
  }
}

/**
 * A field that holds JSON as text: its strings, keys and numbers are visited
 * as the values they are, without their escapes. Only what the visitor changes
 * is written again, so the rest keeps its exact form (a long number would lose
 * digits if the whole text were parsed and written back). Text that is not
 * valid JSON is visited as it is.
 */
export function visitJsonField(holder: Json, key: string, visit: (text: string) => string): void {
  const json = holder[key];
  if (typeof json !== 'string' || json === '') return;
  if (!isJson(json)) return visitField(holder, key, visit);
  holder[key] = json.replace(JSON_LEAF_RE, (leaf: string, quoted?: string, colon?: string) => {
    const value = quoted === undefined ? leaf : (JSON.parse(quoted) as string);
    if (value === '') return leaf;
    const seen = visit(value);
    return seen === value ? leaf : `${JSON.stringify(seen)}${colon ?? ''}`;
  });
}

/**
 * A copy of a JSON value that can be changed without touching the original.
 * Strings are shared, not copied: a request that carries images costs the
 * memory of its structure, not of its images a second time.
 */
export function cloneJson<T>(value: T): T {
  if (Array.isArray(value)) return value.map((item) => cloneJson(item) as unknown) as T;
  if (!isObject(value)) return value;
  const copy: Json = {};
  for (const key of Object.keys(value)) copy[key] = cloneJson(value[key]);
  return copy as T;
}
