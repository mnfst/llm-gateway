import { createResource, type Accessor } from 'solid-js';
import { getAgents } from './api.js';

/**
 * The slug the backend stores a key name under (common/utils/slugify.ts):
 * trim, lowercase, spaces and underscores to hyphens, drop other characters,
 * collapse and strip hyphens. Two names with one slug are one key.
 */
export function keySlug(name: string): string {
  const collapsed = name
    .trim()
    .toLowerCase()
    .replace(/[\s_]+/g, '-')
    .replace(/[^a-z0-9-]/g, '')
    .replace(/-{2,}/g, '-');
  // Edge hyphens trimmed by position, not with a backtracking regex.
  let start = 0;
  let end = collapsed.length;
  while (start < end && collapsed[start] === '-') start++;
  while (end > start && collapsed[end - 1] === '-') end--;
  return collapsed.slice(start, end);
}

/** `label`, or "label 2", "label 3"…: the first name whose slug no key holds. */
export function uniqueKeyName(label: string, taken: ReadonlySet<string>): string {
  let candidate = label;
  for (let n = 2; taken.has(keySlug(candidate)); n++) candidate = `${label} ${n}`;
  return candidate;
}

/**
 * The slugs of the tenant's keys, read while `open` is true. A failed read
 * answers an empty set: a clash then surfaces as the create's own 409.
 */
export function createTakenKeyNames(open: Accessor<boolean>): Accessor<ReadonlySet<string>> {
  const [names] = createResource(
    () => open() || undefined,
    async () => {
      try {
        const data = (await getAgents()) as { agents?: Array<{ agent_name: string }> } | null;
        return new Set((data?.agents ?? []).map((agent) => agent.agent_name));
      } catch {
        return new Set<string>();
      }
    },
  );
  return () => names() ?? new Set<string>();
}
