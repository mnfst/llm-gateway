import { parse } from 'node:querystring';
import {
  PLATFORM_FILTER_KEY,
  PLATFORM_FILTER_PARAM,
  TAG_FILTER_PARAM_PREFIX,
  RESERVED_TAG_NAMES,
  normalizeTagValue,
  validateTagValue,
} from 'manifest-shared';

/** The one DTO field every `tag.<name>=<value>` parameter lands in (C14). */
export const TAG_FILTERS_FIELD = 'tag_filters';

type ParsedQuery = Record<string, string | string[] | Record<string, string | string[]>>;

/**
 * Stored tag values are normalized, so a filter value is too: "website " finds
 * "website". A value the tag rules refuse stays as sent, so the validator
 * refuses it as the MCP filter and a key's tags do: trimming "\tweb" would
 * hide its control character.
 */
function trimFilterValue(value: string): string {
  return validateTagValue(value) === null ? normalizeTagValue(value) : value;
}

/**
 * Express "query parser" (C14). It parses the query string with
 * node:querystring, as Express's default "simple" parser does, then moves every
 * `tag.<name>=<value>` parameter into one object, `tag_filters`, so a DTO
 * can declare it. Everything else is the default parser's output, unchanged, so
 * an unknown parameter is still refused by the global ValidationPipe.
 *
 * Nothing is dropped. A repeated `tag.<name>` keeps its array (several
 * values of one name, matched with OR), and a raw `tag_filters` parameter
 * disables the move, so the DTO validators refuse it. A reserved name
 * (`tag.__proto__`) is never copied into an object; it stays a raw parameter
 * that the whitelist refuses. The Platform filter `platform=<id>` (repeatable)
 * moves too, under PLATFORM_FILTER_KEY, so it reaches every query that takes
 * tag filters.
 */
export function parseQueryWithTagFilters(queryString: string): ParsedQuery {
  const parsed = parse(queryString) as Record<string, string | string[]>;
  if (Object.hasOwn(parsed, TAG_FILTERS_FIELD)) return parsed;

  const tagFilters: Record<string, string | string[]> = {};
  let moved = false;
  // Same null-prototype object as the default parser's output.
  const result: ParsedQuery = Object.create(null) as ParsedQuery;
  for (const [key, value] of Object.entries(parsed)) {
    const name =
      key === PLATFORM_FILTER_PARAM
        ? PLATFORM_FILTER_KEY
        : key.startsWith(TAG_FILTER_PARAM_PREFIX)
          ? key.slice(TAG_FILTER_PARAM_PREFIX.length)
          : null;
    if (name === null || (RESERVED_TAG_NAMES as readonly string[]).includes(name)) {
      result[key] = value;
      continue;
    }
    tagFilters[name] =
      typeof value === 'string' ? trimFilterValue(value) : value.map(trimFilterValue);
    moved = true;
  }
  if (moved) result[TAG_FILTERS_FIELD] = tagFilters;
  return result;
}

interface ExpressLikeApp {
  set(setting: string, value: unknown): unknown;
}

interface HttpAdapterHost {
  getHttpAdapter(): { getInstance(): ExpressLikeApp };
}

/** Install the parser on a Nest app; main.ts and the e2e helper both call this. */
export function applyTagQueryParser(app: HttpAdapterHost): void {
  app.getHttpAdapter().getInstance().set('query parser', parseQueryWithTagFilters);
}
