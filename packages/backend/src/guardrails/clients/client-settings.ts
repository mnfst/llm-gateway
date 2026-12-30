/** The names of an `ignoreCategories` setting: comma-separated, trimmed, compared without case. */
export function ignoredCategories(setting: string | undefined): ReadonlySet<string> {
  const names = (setting ?? '').split(',').map((name) => name.trim().toLowerCase());
  return new Set(names.filter((name) => name !== ''));
}

/** Whether a category is ignored under one of the names it goes by. */
export function isIgnored(ignored: ReadonlySet<string>, ...names: string[]): boolean {
  return names.some((name) => ignored.has(name.trim().toLowerCase()));
}

/** A setting read as a number from `min` to `max`: `fallback` when empty, null when it is not one. */
export function numberSetting(
  setting: string | undefined,
  fallback: number,
  min: number,
  max: number,
): number | null {
  const raw = (setting ?? '').trim();
  if (raw === '') return fallback;
  const value = Number(raw);
  return Number.isFinite(value) && value >= min && value <= max ? value : null;
}
