import type { Labels } from 'manifest-shared';
import { ApiError, fetchJson, fetchMutate } from './core.js';

export interface LabelValueSummary {
  value: string;
  key_count: number;
  last_seen_at: string | null;
}

export interface LabelSummary {
  name: string;
  /** How many values the name has in total; `values` lists at most 100 of them (LEAD-D8). */
  value_count: number;
  /** The most recently seen values first. */
  values: LabelValueSummary[];
}

/**
 * Every label name the workspace uses, with up to 100 values each, the most
 * recently seen first (GET /api/v1/labels). The value combobox suggests those.
 */
export function getLabels(): Promise<LabelSummary[]> {
  return fetchJson<LabelSummary[]>('/labels');
}

export interface BulkLabelsBody {
  agents: string[];
  set?: Labels;
  unset?: string[];
}

/** Labels several keys at once. One key that would break a rule refuses the whole batch. */
export function bulkUpdateLabels(body: BulkLabelsBody) {
  // `updated` counts the listed keys, `changed` the keys whose labels differ afterwards.
  return fetchMutate<{ updated: number; changed: number }>('/agent-labels/bulk', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
}

export interface LabelPairKey {
  agent_name: string;
  display_name: string | null;
  labels: Labels;
}

export interface LabelPairDetail {
  name: string;
  value: string;
  key_count: number;
  /** The live keys that carry the pair, sorted by name. */
  keys: LabelPairKey[];
  first_seen_at: string | null;
  last_seen_at: string | null;
  /**
   * True only when request headers alone ever carried the pair: no key, live or
   * deleted, carries it or was recorded with it (LEAD-D23).
   */
  header_only?: boolean;
}

/**
 * One label value for its page (GET /api/v1/labels/:name/:value). Null when no
 * request or key uses the pair yet; any other failure rejects.
 */
export async function getLabelValue(
  labelName: string,
  labelValue: string,
): Promise<LabelPairDetail | null> {
  try {
    return await fetchJson<LabelPairDetail>(
      `/labels/${encodeURIComponent(labelName)}/${encodeURIComponent(labelValue)}`,
      undefined,
      { cache: false },
    );
  } catch (err) {
    if (err instanceof ApiError && err.status === 404) return null;
    throw err;
  }
}
