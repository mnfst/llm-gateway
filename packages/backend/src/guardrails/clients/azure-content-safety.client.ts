import type { GuardrailCheckResult } from 'manifest-shared';
import { GuardrailCheckError, type GuardrailClientArgs } from '../guardrail-check.types';
import { AZURE_TEXT_MAX_CHARS, postToContentSafety } from './azure-content-safety-api';
import { mapInBatches } from './batches';
import { ignoredCategories, isIgnored, numberSetting } from './client-settings';
import { cleanCategories, isRecord, unreadable } from './guardrail-http';
import { splitText } from './text-chunks';

/** Texts analyzed at the same time: the free tier allows 5 calls a second. */
const PARALLEL_TEXTS = 4;
const DEFAULT_SEVERITY = 2;
const MAX_SEVERITY = 7;

/** The categories Azure rated at `threshold` or above in one text. */
export function azureFlaggedCategories(answer: unknown, threshold: number): string[] {
  const analysis: unknown = isRecord(answer) ? answer.categoriesAnalysis : undefined;
  if (!Array.isArray(analysis) || analysis.length === 0) throw unreadable();
  const flagged: string[] = [];
  for (const item of analysis as unknown[]) {
    if (!isRecord(item)) throw unreadable();
    const { category, severity } = item;
    if (typeof category !== 'string' || typeof severity !== 'number') throw unreadable();
    if (severity >= threshold) flagged.push(category);
  }
  return flagged;
}

export async function checkWithAzureContentSafety(
  args: GuardrailClientArgs,
): Promise<GuardrailCheckResult> {
  const threshold = numberSetting(args.settings.severity, DEFAULT_SEVERITY, 0, MAX_SEVERITY);
  if (threshold === null) throw new GuardrailCheckError('invalid_settings');
  const ignored = ignoredCategories(args.settings.ignoreCategories);
  const analyze = async (text: string): Promise<string[]> => {
    const body = { text, outputType: 'EightSeverityLevels' };
    return azureFlaggedCategories(await postToContentSafety(args, 'text:analyze', body), threshold);
  };

  const parts = args.input.texts.flatMap((text) => splitText(text, AZURE_TEXT_MAX_CHARS));
  const found = (await mapInBatches(parts, PARALLEL_TEXTS, analyze)).flat();
  const categories = cleanCategories(found.filter((name) => !isIgnored(ignored, name)));
  return { flagged: categories.length > 0, categories, entities: [] };
}
