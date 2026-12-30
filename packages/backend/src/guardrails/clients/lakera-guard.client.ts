import type { GuardrailCheckResult } from 'manifest-shared';
import { GuardrailCheckError, type GuardrailClientArgs } from '../guardrail-check.types';
import { lakeraEndpoint } from '../guardrail-rules';
import { cleanCategories, isRecord, postJson, unreadable } from './guardrail-http';

interface LakeraMessage {
  role: 'system' | 'user' | 'assistant' | 'tool';
  content: string;
}

/** The texts under the role of who wrote them; an answer comes after what the user asked. */
export function lakeraMessages(input: GuardrailClientArgs['input']): LakeraMessage[] {
  const fallback = input.phase === 'request' ? 'user' : 'assistant';
  const messages = input.texts.map((content, index): LakeraMessage => ({
    role: input.roles?.[index] ?? fallback,
    content,
  }));
  if (input.phase === 'request' || !input.userText) return messages;
  return [{ role: 'user', content: input.userText }, ...messages];
}

export function parseLakeraAnswer(answer: unknown): GuardrailCheckResult {
  if (!isRecord(answer) || typeof answer.flagged !== 'boolean') throw unreadable();
  const breakdown: unknown[] = Array.isArray(answer.breakdown) ? answer.breakdown : [];
  const detected = breakdown
    .filter((item): item is Record<string, unknown> => isRecord(item) && item.detected === true)
    .map((item) => item.detector_type);
  return { flagged: answer.flagged, categories: cleanCategories(detected), entities: [] };
}

export async function checkWithLakeraGuard(
  args: GuardrailClientArgs,
): Promise<GuardrailCheckResult> {
  const url = lakeraEndpoint(args.settings);
  if (url === null) throw new GuardrailCheckError('invalid_settings');
  const projectId = (args.settings.projectId ?? '').trim();
  const answer = await postJson({
    fetchFn: args.fetchFn,
    url,
    apiKey: args.apiKey,
    body: {
      messages: lakeraMessages(args.input),
      breakdown: true,
      ...(projectId ? { project_id: projectId } : {}),
    },
    signal: args.signal,
  });
  return parseLakeraAnswer(answer);
}
