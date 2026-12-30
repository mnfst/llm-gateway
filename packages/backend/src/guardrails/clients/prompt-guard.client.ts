import type { GuardrailCheckResult } from 'manifest-shared';
import {
  GuardrailCheckError,
  notFlagged,
  type GuardrailClientArgs,
} from '../guardrail-check.types';
import { mapInBatches } from './batches';
import { numberSetting } from './client-settings';
import { unreadable } from './guardrail-http';
import { chatCompletionText } from './openai-chat';
import { splitText } from './text-chunks';

/** The model reads 512 tokens: about this many characters. */
const CHUNK_CHARS = 1500;
const MAX_CHUNKS = 12;
const PARALLEL_CHUNKS = 3;
const MAX_TOKENS = 16;
const DEFAULT_THRESHOLD = 0.5;
export const PROMPT_INJECTION = 'Prompt injection';

const ATTACK_LABELS: ReadonlySet<string> = new Set([
  'MALICIOUS',
  'INJECTION',
  'JAILBREAK',
  'LABEL_1',
  'UNSAFE',
]);
const CLEAN_LABELS: ReadonlySet<string> = new Set(['BENIGN', 'SAFE', 'LABEL_0']);

/** Every text in parts the model can read; the first and the last parts when there are too many. */
export function promptGuardChunks(texts: string[]): string[] {
  const chunks = texts.flatMap((text) => splitText(text, CHUNK_CHARS));
  if (chunks.length <= MAX_CHUNKS) return chunks;
  const half = MAX_CHUNKS / 2;
  return [...chunks.slice(0, half), ...chunks.slice(-half)];
}

/**
 * Whether one answer of the model says attack. Hosts do not document what it
 * writes: a probability from 0 to 1 and a label are both read.
 */
export function isPromptAttack(content: string, threshold: number): boolean {
  const text = content.trim();
  const score = text === '' ? NaN : Number(text);
  if (score >= 0 && score <= 1) return score >= threshold;
  const label = text.replace(/[^a-z0-9_]/gi, '').toUpperCase();
  if (ATTACK_LABELS.has(label)) return true;
  if (CLEAN_LABELS.has(label)) return false;
  throw unreadable();
}

export async function checkWithPromptGuard(
  args: GuardrailClientArgs,
): Promise<GuardrailCheckResult> {
  const threshold = numberSetting(args.settings.threshold, DEFAULT_THRESHOLD, 0, 1);
  if (threshold === null) throw new GuardrailCheckError('invalid_settings');
  const check = async (chunk: string): Promise<boolean> => {
    const content = await chatCompletionText(args, [{ role: 'user', content: chunk }], MAX_TOKENS);
    return isPromptAttack(content, threshold);
  };
  const verdicts = await mapInBatches(promptGuardChunks(args.input.texts), PARALLEL_CHUNKS, check);
  if (!verdicts.some(Boolean)) return notFlagged();
  return { flagged: true, categories: [PROMPT_INJECTION], entities: [] };
}
