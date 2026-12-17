import type { Tags } from 'manifest-shared';
import { ApiError, fetchJson, fetchMutate } from './core.js';

export interface TagValueSummary {
  value: string;
  key_count: number;
  last_seen_at: string | null;
}

export interface TagSummary {
  name: string;
  /** How many values the name has in total; `values` lists at most 100 of them (LEAD-D8). */
  value_count: number;
  /** The most recently seen values first. */
  values: TagValueSummary[];
}

/**
 * Every tag name the workspace uses, with up to 100 values each, the most
 * recently seen first (GET /api/v1/tags). The value combobox suggests those.
 */
export function getTags(): Promise<TagSummary[]> {
  return fetchJson<TagSummary[]>('/tags');
}

export interface BulkTagsBody {
  agents: string[];
  set?: Tags;
  unset?: string[];
}

/** Tags several keys at once. One key that would break a rule refuses the whole batch. */
export function bulkUpdateTags(body: BulkTagsBody) {
  // `updated` counts the listed keys, `changed` the keys whose tags differ afterwards.
  return fetchMutate<{ updated: number; changed: number }>('/agent-tags/bulk', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
}

export interface TagPairKey {
  agent_name: string;
  display_name: string | null;
  tags: Tags;
}

export interface TagPairDetail {
  name: string;
  value: string;
  key_count: number;
  /** The live keys that carry the pair, sorted by name. */
  keys: TagPairKey[];
  first_seen_at: string | null;
  last_seen_at: string | null;
}

/**
 * One tag value for its page (GET /api/v1/tags/:name/:value). Null when no
 * request or key uses the pair yet; any other failure rejects.
 */
export async function getTagValue(
  tagName: string,
  tagValue: string,
): Promise<TagPairDetail | null> {
  try {
    return await fetchJson<TagPairDetail>(
      `/tags/${encodeURIComponent(tagName)}/${encodeURIComponent(tagValue)}`,
      undefined,
      { cache: false },
    );
  } catch (err) {
    if (err instanceof ApiError && err.status === 404) return null;
    throw err;
  }
}
