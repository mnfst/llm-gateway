import type { GuardrailCheckResult } from 'manifest-shared';
import { GuardrailCheckError, type GuardrailClientArgs } from '../guardrail-check.types';
import { bedrockEndpoint } from '../guardrail-rules';
import { cleanCategories, isRecord, postJson, unreadable } from './guardrail-http';

const INTERVENED = 'GUARDRAIL_INTERVENED';

/** Where an assessment lists what it found: [policy, list, field that names the item]. */
const ASSESSMENT_LISTS: ReadonlyArray<readonly [string, string, string]> = [
  ['topicPolicy', 'topics', 'name'],
  ['contentPolicy', 'filters', 'type'],
  ['wordPolicy', 'customWords', 'match'],
  ['wordPolicy', 'managedWordLists', 'type'],
  ['sensitiveInformationPolicy', 'piiEntities', 'type'],
  ['sensitiveInformationPolicy', 'regexes', 'name'],
];

/** An item counts unless the guardrail says it was not detected, or let it through. */
function acted(item: unknown): item is Record<string, unknown> {
  return isRecord(item) && item.detected !== false && item.action !== 'NONE';
}

export function bedrockCategories(assessments: unknown): string[] {
  const found: unknown[] = [];
  for (const assessment of Array.isArray(assessments) ? (assessments as unknown[]) : []) {
    if (!isRecord(assessment)) continue;
    for (const [policyKey, listKey, nameKey] of ASSESSMENT_LISTS) {
      const policy = assessment[policyKey];
      const items: unknown = isRecord(policy) ? policy[listKey] : undefined;
      if (!Array.isArray(items)) continue;
      for (const item of items as unknown[]) if (acted(item)) found.push(item[nameKey]);
    }
  }
  return cleanCategories(found);
}

export function parseBedrockAnswer(answer: unknown): GuardrailCheckResult {
  if (!isRecord(answer) || typeof answer.action !== 'string') throw unreadable();
  return {
    flagged: answer.action === INTERVENED,
    categories: bedrockCategories(answer.assessments),
    entities: [],
  };
}

export async function checkWithBedrockGuardrails(
  args: GuardrailClientArgs,
): Promise<GuardrailCheckResult> {
  const url = bedrockEndpoint(args.settings);
  if (url === null) throw new GuardrailCheckError('invalid_settings');
  const answer = await postJson({
    fetchFn: args.fetchFn,
    url,
    apiKey: args.apiKey,
    body: {
      source: args.input.phase === 'request' ? 'INPUT' : 'OUTPUT',
      content: args.input.texts.map((text) => ({ text: { text } })),
    },
    signal: args.signal,
  });
  return parseBedrockAnswer(answer);
}
