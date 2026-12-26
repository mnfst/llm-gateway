import { BadRequestException } from '@nestjs/common';
import {
  MAX_TAGS_PER_KEY,
  trimTagValues,
  validateTagName,
  validateTags,
  type Tags,
} from 'manifest-shared';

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

/** True when both maps hold the same names with the same values, in any order. */
export function sameTags(a: Tags, b: Tags): boolean {
  const names = Object.keys(a);
  return (
    names.length === Object.keys(b).length &&
    names.every((name) => Object.prototype.hasOwnProperty.call(b, name) && a[name] === b[name])
  );
}

/**
 * The tag fields of a key update: `tags` replaces the whole map; `setTags`
 * adds or changes pairs and `unsetTags` removes names, leaving the other tags
 * as they are, so two writers that each add a tag never lose one.
 */
export interface TagChanges {
  tags?: Tags;
  setTags?: Tags;
  unsetTags?: string[];
}

/** True when the update sends any tag field. */
export function tagFieldsSent(changes: TagChanges): boolean {
  return (
    changes.tags !== undefined || changes.setTags !== undefined || changes.unsetTags !== undefined
  );
}

/**
 * Checks the shape of every tag field sent. The DTO refuses these too; this
 * keeps every caller (CLI, MCP) on the same rule, so a null map is a 400 that
 * names the field, never a 500.
 */
function assertTagChangesShape(changes: TagChanges): void {
  const tagsError = changes.tags !== undefined ? validateTags(changes.tags) : null;
  if (tagsError) throw new BadRequestException(`tags: ${tagsError}`);
  const setError = changes.setTags !== undefined ? validateTags(changes.setTags) : null;
  if (setError) throw new BadRequestException(`set_tags: ${setError}`);
  if (changes.unsetTags === undefined) return;
  if (!Array.isArray(changes.unsetTags)) {
    throw new BadRequestException('unset_tags: Send a list of tag names.');
  }
  for (const name of changes.unsetTags) {
    const nameError = validateTagName(name);
    if (nameError) throw new BadRequestException(`unset_tags: ${nameError}`);
  }
}

/**
 * The map a key ends with after an update, from its current (locked) map:
 * `tags` replaces it, `setTags` then `unsetTags` change it (as the bulk
 * endpoint does), neither leaves it as it is. Both forms at once are refused.
 * Values come back normalized.
 */
export function nextKeyTags(current: Tags, changes: TagChanges): Tags {
  const replace = changes.tags !== undefined;
  const delta = changes.setTags !== undefined || changes.unsetTags !== undefined;
  if (replace && delta) {
    throw new BadRequestException(
      'Send tags to replace the map, or set_tags / unset_tags to change it, not both.',
    );
  }
  assertTagChangesShape(changes);
  if (replace) return trimTagValues(changes.tags!);
  if (!delta) return current;
  const set = changes.setTags ? trimTagValues(changes.setTags) : undefined;
  return applyTagChanges(current, set, changes.unsetTags);
}

/** The pairs of `before` that `after` no longer carries with the same value. */
export function droppedPairs(before: Tags, after: Tags): Array<[string, string]> {
  return Object.entries(before).filter(
    ([name, value]) => !Object.prototype.hasOwnProperty.call(after, name) || after[name] !== value,
  );
}

/**
 * The pairs an update gave the key, to remember in tenant_tags: the whole new
 * map on a replace, the `setTags` pairs that stay on a change.
 */
export function writtenTags(changes: TagChanges, after: Tags): Tags {
  if (changes.tags !== undefined) return after;
  const names = Object.keys(changes.setTags ?? {});
  return Object.fromEntries(
    names
      .filter((name) => Object.prototype.hasOwnProperty.call(after, name))
      .map((name) => [name, after[name]!]),
  );
}
