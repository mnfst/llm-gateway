import {
  WORKFLOW_DEFAULT_GUARD_MESSAGE,
  createSensitiveFinder,
  maskSpans,
  redactSpans,
  type KnownValue,
  type MaskVault,
  type SensitiveFinder,
  type WorkflowGuardNode,
  type WorkflowPlaceholderTag,
  type WorkflowTraceDetail,
} from 'manifest-shared';
import {
  failureReason,
  usageDetail,
  withTimeout,
  type StepOutcome,
  type StepUsage,
  type WorkflowDetect,
  type WorkflowInput,
} from './workflow-steps';

/** Answer of a guardrail that could not check the request and is set to stop it. */
export const GUARD_UNCHECKED_MESSAGE =
  'This request could not be checked for sensitive data, so it was stopped. Try again in a moment.';

interface Detection {
  known: KnownValue[];
  detail: WorkflowTraceDetail;
  usage?: StepUsage;
  failed: boolean;
}

/** The listed names, plus what the detection model finds when the step has one. */
async function knownValues(
  node: WorkflowGuardNode,
  texts: string[],
  detect: WorkflowDetect,
): Promise<Detection> {
  const known: KnownValue[] = node.terms.map((value) => ({ tag: 'NAME', value }));
  const ai = node.ai;
  if (!ai || ai.kinds.length === 0) return { known, detail: {}, failed: false };
  try {
    const route = ai.route;
    if (!route) throw new Error('no_model');
    const found = await withTimeout(detect({ ...node, ai: { ...ai, route } }, texts), ai.timeoutMs);
    const detail = { detection: 'ok', detected: found.values.length, ...usageDetail(found.usage) };
    return { known: [...known, ...found.values], detail, usage: found.usage, failed: false };
  } catch (error) {
    return { known, detail: { detection: 'failed', failed: failureReason(error) }, failed: true };
  }
}

/** Counts what a finder sees in the texts: the total, and a line like `EMAIL 2, IBAN 1`. */
export function tally(texts: string[], find: SensitiveFinder): { found: number; types: string } {
  const counts = new Map<WorkflowPlaceholderTag, number>();
  let found = 0;
  for (const text of texts) {
    for (const span of find(text)) {
      counts.set(span.tag, (counts.get(span.tag) ?? 0) + 1);
      found += 1;
    }
  }
  const types = [...counts].map(([tag, count]) => `${tag} ${count}`).join(', ');
  return { found, types };
}

/**
 * A guardrail on the request: finds sensitive values in every text a provider
 * would read, then masks them, removes them, or stops the request.
 */
export async function runGuard(
  node: WorkflowGuardNode,
  input: WorkflowInput,
  vault: MaskVault,
  detect: WorkflowDetect,
): Promise<StepOutcome> {
  const texts = input.texts.read().map((entry) => entry.text);
  const detection = await knownValues(node, texts, detect);
  const base: WorkflowTraceDetail = { action: node.action, ...detection.detail };
  if (detection.failed && node.ai?.onError === 'block') {
    return {
      output: null,
      blocked: GUARD_UNCHECKED_MESSAGE,
      detail: { ...base, found: 0, blocked: true },
    };
  }

  const find = createSensitiveFinder({ detectors: node.detectors, known: detection.known });
  const { found, types } = tally(texts, find);
  const detail: WorkflowTraceDetail = { ...base, found, types };
  if (node.action === 'block') {
    if (found === 0) return { output: 'next', detail, usage: detection.usage };
    return {
      output: null,
      blocked: node.message || WORKFLOW_DEFAULT_GUARD_MESSAGE,
      detail: { ...detail, blocked: true },
      usage: detection.usage,
    };
  }
  if (found > 0) {
    input.texts.rewrite((text) => {
      const spans = find(text);
      return node.action === 'mask' ? maskSpans(text, spans, vault) : redactSpans(text, spans);
    });
  }
  return { output: 'next', detail, usage: detection.usage };
}
