import { z } from 'zod';
import { RESERVED_TAG_NAMES, validateTagName } from 'manifest-shared';

const RESERVED_NAMES: ReadonlySet<string> = new Set(RESERVED_TAG_NAMES);

/**
 * LEAD-D9 on the MCP surface. z.record copies the arguments into a new object,
 * and assigning an own "__proto__" key there sets the prototype instead, so the
 * name vanished before validateTags ran: the call then wiped the key's
 * tags. This step reads the own keys of the raw JSON object first and
 * refuses a reserved name with the shared sentence, so nothing is written.
 */
function refuseReservedNames<T extends z.ZodType>(schema: T) {
  return z.preprocess((raw, ctx) => {
    if (raw !== null && typeof raw === 'object' && !Array.isArray(raw)) {
      for (const name of Object.keys(raw)) {
        if (RESERVED_NAMES.has(name)) {
          ctx.addIssue({ code: 'custom', message: validateTagName(name) as string });
        }
      }
    }
    return raw;
  }, schema);
}

export const TAGS_SCHEMA = refuseReservedNames(z.record(z.string(), z.string()));
/** A requests filter: one value, or a list of values that match any of them. */
export const TAG_FILTERS_SCHEMA = refuseReservedNames(
  z.record(z.string(), z.union([z.string(), z.array(z.string())])),
);
