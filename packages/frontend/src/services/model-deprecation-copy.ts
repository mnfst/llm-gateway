import type { ModelDeprecation } from './api/model-deprecations.js';

/** How loud a tag is: `danger` once retired, `warning` when close, else `neutral`. */
export type DeprecationTone = 'danger' | 'warning' | 'neutral';

const shortDateFormat = new Intl.DateTimeFormat('en-US', {
  month: 'short',
  day: 'numeric',
  year: 'numeric',
  timeZone: 'UTC',
});
const longDateFormat = new Intl.DateTimeFormat('en-US', {
  month: 'long',
  day: 'numeric',
  year: 'numeric',
  timeZone: 'UTC',
});

const asDate = (day: string): Date => new Date(`${day}T00:00:00Z`);

/** `2027-01-06` as `Jan 6, 2027`. Catalogue dates are calendar days, so no time zone shifts them. */
export function formatShortDay(day: string): string {
  return shortDateFormat.format(asDate(day));
}

/** `2027-01-06` as `January 6, 2027`. */
export function formatLongDay(day: string): string {
  return longDateFormat.format(asDate(day));
}

export function deprecationTone(deprecation: Pick<ModelDeprecation, 'level'>): DeprecationTone {
  if (deprecation.level === 'retired') return 'danger';
  return deprecation.level === 'imminent' ? 'warning' : 'neutral';
}

/** `today`, `tomorrow`, or `in N days`. */
export function daysPhrase(days: number): string {
  if (days <= 0) return 'today';
  return days === 1 ? 'tomorrow' : `in ${days} days`;
}

/** The few words shown on the tag. */
export function deprecationTagLabel(
  deprecation: Pick<ModelDeprecation, 'level' | 'shutdown_on' | 'days_until_shutdown'>,
): string {
  switch (deprecation.level) {
    case 'retired':
      return 'Retired';
    case 'redirected':
      return 'Redirected';
    case 'imminent':
      return deprecation.days_until_shutdown === null
        ? 'Retires soon'
        : `Retires ${daysPhrase(deprecation.days_until_shutdown)}`;
    case 'scheduled':
      return deprecation.shutdown_on
        ? `Retires ${formatShortDay(deprecation.shutdown_on)}`
        : 'Deprecated';
    default:
      return 'Deprecated';
  }
}

function failsSentence(d: ModelDeprecation): string {
  if (!d.shutdown_on) {
    return `${d.provider_name} has deprecated ${d.model}. No shutdown date is announced yet.`;
  }
  const day = formatLongDay(d.shutdown_on);
  return d.level === 'retired'
    ? `${d.provider_name} shut down ${d.model} on ${day}. Calls to it fail.`
    : `${d.provider_name} shuts down ${d.model} on ${day}.`;
}

function redirectedSentence(d: ModelDeprecation): string {
  if (!d.shutdown_on) {
    return `${d.provider_name} now routes calls for ${d.model} to a newer model.`;
  }
  const day = formatLongDay(d.shutdown_on);
  return d.level === 'redirected'
    ? `${d.provider_name} has routed calls for ${d.model} to a newer model since ${day}.`
    : `${d.provider_name} will route calls for ${d.model} to a newer model from ${day}.`;
}

/**
 * The full sentence behind a tag, for its tooltip, for example "OpenAI shuts
 * down gpt-4o-mini-tts on January 6, 2027. Move to gpt-realtime-2.1-mini,
 * recommended by OpenAI."
 */
export function deprecationSentence(deprecation: ModelDeprecation): string {
  const what =
    deprecation.outcome === 'redirected'
      ? redirectedSentence(deprecation)
      : failsSentence(deprecation);
  return deprecation.replacement ? `${what} ${deprecation.replacement}` : what;
}
