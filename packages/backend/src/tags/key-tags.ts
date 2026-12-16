import { MAX_TAGS_PER_KEY, type Tags } from 'manifest-shared';

/** A key's tags after a bulk write: `set` first, then `unset`. */
export function applyTagChanges(current: Tags, set?: Tags, unset?: string[]): Tags {
  const next: Tags = { ...current, ...(set ?? {}) };
  for (const name of unset ?? []) delete next[name];
  return next;
}

/**
 * The save rule of a key's tags, as a sentence that names the key, or null:
 * at most {@link MAX_TAGS_PER_KEY} tags, a technical ceiling.
 */
export function keyTagsError(keyName: string, tags: Tags): string | null {
  const count = Object.keys(tags).length;
  if (count > MAX_TAGS_PER_KEY) {
    return `Key "${keyName}" would hold ${count} tags. A key holds at most ${MAX_TAGS_PER_KEY}.`;
  }
  return null;
}
