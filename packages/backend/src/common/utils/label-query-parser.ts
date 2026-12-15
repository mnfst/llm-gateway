import { parse } from 'node:querystring';
import { LABEL_FILTER_PARAM_PREFIX, RESERVED_LABEL_NAMES } from 'manifest-shared';

/** The one DTO field every `label.<name>=<value>` parameter lands in (C14). */
export const LABEL_FILTERS_FIELD = 'label_filters';

type ParsedQuery = Record<string, string | string[] | Record<string, string | string[]>>;

/**
 * Express "query parser" (C14). It parses the query string with
 * node:querystring, as Express's default "simple" parser does, then moves every
 * `label.<name>=<value>` parameter into one object, `label_filters`, so a DTO
 * can declare it. Everything else is the default parser's output, unchanged, so
 * an unknown parameter is still refused by the global ValidationPipe.
 *
 * Nothing is dropped. A repeated `label.<name>` keeps its array, and a raw
 * `label_filters` parameter disables the move, so the DTO validators refuse
 * both. A reserved name (`label.__proto__`) is never copied into an object; it
 * stays a raw parameter that the whitelist refuses.
 */
export function parseQueryWithLabelFilters(queryString: string): ParsedQuery {
  const parsed = parse(queryString) as Record<string, string | string[]>;
  if (Object.hasOwn(parsed, LABEL_FILTERS_FIELD)) return parsed;

  const labelFilters: Record<string, string | string[]> = {};
  let moved = false;
  // Same null-prototype object as the default parser's output.
  const result: ParsedQuery = Object.create(null) as ParsedQuery;
  for (const [key, value] of Object.entries(parsed)) {
    const name = key.startsWith(LABEL_FILTER_PARAM_PREFIX)
      ? key.slice(LABEL_FILTER_PARAM_PREFIX.length)
      : null;
    if (name === null || (RESERVED_LABEL_NAMES as readonly string[]).includes(name)) {
      result[key] = value;
      continue;
    }
    labelFilters[name] = value;
    moved = true;
  }
  if (moved) result[LABEL_FILTERS_FIELD] = labelFilters;
  return result;
}

interface ExpressLikeApp {
  set(setting: string, value: unknown): unknown;
}

interface HttpAdapterHost {
  getHttpAdapter(): { getInstance(): ExpressLikeApp };
}

/** Install the parser on a Nest app; main.ts and the e2e helper both call this. */
export function applyLabelQueryParser(app: HttpAdapterHost): void {
  app.getHttpAdapter().getInstance().set('query parser', parseQueryWithLabelFilters);
}
