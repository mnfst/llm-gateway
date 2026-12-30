import { createHash } from 'crypto';
import type { KnownValue } from 'manifest-shared';
import { TtlCache } from '../../common/utils/ttl-cache';
import { buildDetectionRequest, readDetectionResponse } from '../workflow/workflow-ai-detection';
import { WORKFLOW_MESSAGE_MAX_CHARS } from '../workflow/workflow-request';
import type { GuardWithAi, StepUsage, WorkflowDetection } from '../workflow/workflow-steps';
import type { ModelCallContext, WorkflowModelCaller } from './workflow-model-caller';

/** How long the values a detection model found in a text are remembered, in memory only. */
const DETECTION_CACHE_TTL_MS = 60 * 60_000;
const DETECTION_CACHE_MAX_TEXTS = 5_000;
const DETECTION_SEPARATOR = '\n\n---\n\n';

export function sumUsage(usages: (StepUsage | undefined)[]): StepUsage {
  const total: StepUsage = { calls: 0, inputTokens: 0, outputTokens: 0, costUsd: 0 };
  for (const usage of usages) {
    if (!usage) continue;
    total.calls += usage.calls;
    total.inputTokens += usage.inputTokens;
    total.outputTokens += usage.outputTokens;
    total.costUsd =
      total.costUsd === null || usage.costUsd === null ? null : total.costUsd + usage.costUsd;
  }
  return total;
}

/**
 * Finds names, organizations or addresses in a request with the model a
 * Guardrail step names, and remembers what it found in each text.
 */
export class WorkflowDetector {
  /** Per text and detection model: the values found. Never written anywhere. */
  private readonly detections = new TtlCache<string, KnownValue[]>({
    maxSize: DETECTION_CACHE_MAX_TEXTS,
    ttlMs: DETECTION_CACHE_TTL_MS,
  });

  constructor(private readonly models: WorkflowModelCaller) {}

  /**
   * Asks the detection model about the texts it has not seen yet. The caller
   * sends its whole conversation on every turn, so only the new messages cost
   * a call; what was found in the earlier ones is remembered for an hour.
   */
  async detect(
    node: GuardWithAi,
    texts: string[],
    context: ModelCallContext,
  ): Promise<WorkflowDetection> {
    const { route, kinds } = node.ai;
    const scope = `${route.provider}|${route.authType}|${route.model}|${kinds.join(',')}|`;
    const keyOf = (text: string) =>
      createHash('sha256')
        .update(scope + text)
        .digest('hex');
    const values: KnownValue[] = [];
    const fresh: string[] = [];
    // The model reads the start of a long text only, so that start is what is remembered.
    for (const text of new Set(texts.map((entry) => entry.slice(0, WORKFLOW_MESSAGE_MAX_CHARS)))) {
      const known = this.detections.get(keyOf(text));
      if (known) values.push(...known);
      else if (text.trim().length > 1) fresh.push(text);
    }
    const usages: StepUsage[] = [];
    await Promise.all(
      this.batches(fresh).map(async (batch) => {
        const document = batch.join(DETECTION_SEPARATOR);
        const request = buildDetectionRequest(this.models.modelId(route), kinds, document);
        const answer = await this.models.call(route, request, context);
        const found = readDetectionResponse(answer.json, kinds, document);
        usages.push(answer.usage);
        values.push(...found);
        for (const text of batch) {
          const lower = text.toLowerCase();
          const inText = found.filter((entry) => lower.includes(entry.value.toLowerCase()));
          this.detections.set(keyOf(text), inText);
        }
      }),
    );
    return { values, usage: usages.length > 0 ? sumUsage(usages) : undefined };
  }

  /** Groups texts into documents the detection model can read in one call each. */
  private batches(texts: string[]): string[][] {
    const batches: string[][] = [];
    let size = 0;
    for (const cut of texts) {
      const last = batches[batches.length - 1];
      if (!last || size + cut.length > WORKFLOW_MESSAGE_MAX_CHARS) {
        batches.push([cut]);
        size = cut.length;
      } else {
        last.push(cut);
        size += cut.length + DETECTION_SEPARATOR.length;
      }
    }
    return batches;
  }
}
