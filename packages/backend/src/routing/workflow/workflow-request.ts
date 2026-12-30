import type { IncomingHttpHeaders } from 'http';
import { WORKFLOW_METADATA_HEADER_PREFIX, type WorkflowRunResult } from 'manifest-shared';

/**
 * Longest text handed to a decision model. A longer one is never cut: the
 * model would answer about a part, so the decision is `unsure`.
 */
export const WORKFLOW_DECISION_MAX_CHARS = 120_000;
/** What the user asked, given to a model that judges an answer: context only, so it may be cut. */
export const WORKFLOW_CONTEXT_MAX_CHARS = 8_000;

type RawHeaders = IncomingHttpHeaders | Record<string, unknown> | undefined;

/** Lower-cased headers that carry exactly one text value. */
export function workflowHeaders(headers: RawHeaders): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [name, value] of Object.entries(headers ?? {})) {
    if (typeof value === 'string') out[name.toLowerCase()] = value;
  }
  return out;
}

function addEntry(target: Record<string, string>, rawKey: string, value: unknown): void {
  const key = rawKey.trim().toLowerCase();
  if (key === '' || typeof value !== 'string' || value.trim() === '') return;
  target[key] = value.trim();
}

/**
 * Metadata the caller sent back: `x-manifest-metadata-<key>` headers, then the
 * text entries of the body's `metadata` object, which win on the same key.
 */
export function workflowMetadata(
  body: Record<string, unknown> | undefined,
  headers: Record<string, string>,
): Record<string, string> {
  const metadata: Record<string, string> = {};
  for (const [name, value] of Object.entries(headers)) {
    if (!name.startsWith(WORKFLOW_METADATA_HEADER_PREFIX)) continue;
    addEntry(metadata, name.slice(WORKFLOW_METADATA_HEADER_PREFIX.length), value);
  }
  const raw = body?.metadata;
  if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
    for (const [key, value] of Object.entries(raw)) addEntry(metadata, key, value);
  }
  return metadata;
}

/** Steps whose branch is part of the path. */
const BRANCHING: ReadonlySet<string> = new Set(['condition', 'decision']);

/**
 * The path a run took, for the `X-Manifest-Workflow-Path` response header:
 * `request>mask>already-private:false>risk:no>model`. Only the steps before the
 * answer: the header leaves before the steps after the model have run.
 */
export function workflowPathHeader(result: Pick<WorkflowRunResult, 'steps'>): string {
  return result.steps
    .filter((step) => step.phase === 'request')
    .map((step) =>
      BRANCHING.has(step.type) && step.output ? `${step.nodeId}:${step.output}` : step.nodeId,
    )
    .join('>');
}
