import type { GuardrailCheckResult } from 'manifest-shared';
import type { GuardrailClientArgs } from '../guardrail-check.types';
import { ignoredCategories, isIgnored } from './client-settings';
import { cleanCategories, isRecord, postJson, unreadable } from './guardrail-http';

const MODERATIONS_URL = 'https://api.openai.com/v1/moderations';
const DEFAULT_MODEL = 'omni-moderation-latest';

/** The categories OpenAI set on any of the texts, in its own words, without the ignored ones. */
export function parseModerationAnswer(
  answer: unknown,
  ignored: ReadonlySet<string> = new Set(),
): GuardrailCheckResult {
  const results: unknown = isRecord(answer) ? answer.results : undefined;
  if (!Array.isArray(results) || results.length === 0) throw unreadable();
  const found: string[] = [];
  for (const result of results as unknown[]) {
    if (!isRecord(result) || !isRecord(result.categories)) throw unreadable();
    for (const [name, set] of Object.entries(result.categories)) {
      if (set === true && !isIgnored(ignored, name)) found.push(name);
    }
  }
  const categories = cleanCategories(found);
  return { flagged: categories.length > 0, categories, entities: [] };
}

export async function checkWithOpenAiModeration(
  args: GuardrailClientArgs,
): Promise<GuardrailCheckResult> {
  const answer = await postJson({
    fetchFn: args.fetchFn,
    url: MODERATIONS_URL,
    apiKey: args.apiKey,
    body: { model: args.settings.model || DEFAULT_MODEL, input: args.input.texts },
    signal: args.signal,
  });
  return parseModerationAnswer(answer, ignoredCategories(args.settings.ignoreCategories));
}
