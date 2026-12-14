import type { Labels } from 'manifest-shared';
import { fetchJson, fetchMutate } from './core.js';

export interface LabelValueSummary {
  value: string;
  key_count: number;
  last_seen_at: string | null;
}

export interface LabelSummary {
  name: string;
  values: LabelValueSummary[];
}

/** Every label name the workspace uses, with its values (GET /api/v1/labels). */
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
  return fetchMutate<{ updated: number }>('/agent-labels/bulk', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
}
