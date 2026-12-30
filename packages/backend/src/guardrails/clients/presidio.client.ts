import type { GuardrailCheckResult, GuardrailEntity } from 'manifest-shared';
import { GuardrailCheckError, type GuardrailClientArgs } from '../guardrail-check.types';
import { mapInBatches } from './batches';
import { TEXT_SEPARATOR } from '../guardrail-windows';
import { numberSetting } from './client-settings';
import {
  cleanCategories,
  isRecord,
  postJson,
  unreadable,
  withoutTrailingSlash,
} from './guardrail-http';

/** Texts analyzed at the same time. */
const PARALLEL_TEXTS = 8;
const DEFAULT_SCORE_THRESHOLD = 0.5;
/** More values than this in one text is not an analysis: the answer is refused. */
export const MAX_ENTITIES_PER_TEXT = 1_000;
const SURROGATE = /[\uD800-\uDFFF]/;

/**
 * Presidio counts in Unicode characters (Python), JavaScript in UTF-16 units:
 * the two differ as soon as a text holds an emoji. The text is split into
 * characters once, whatever the number of values found in it.
 */
function characterSlicer(text: string): (start: number, end: number) => string {
  if (!SURROGATE.test(text)) return (start, end) => text.slice(start, end);
  const characters = Array.from(text);
  return (start, end) => characters.slice(start, end).join('');
}

/** The values Presidio found in one text. */
export function presidioEntities(text: string, answer: unknown): GuardrailEntity[] {
  if (!Array.isArray(answer) || answer.length > MAX_ENTITIES_PER_TEXT) throw unreadable();
  const slice = characterSlicer(text);
  const entities: GuardrailEntity[] = [];
  for (const item of answer as unknown[]) {
    if (!isRecord(item)) throw unreadable();
    const { entity_type: type, start, end } = item;
    if (typeof type !== 'string' || !Number.isInteger(start) || !Number.isInteger(end)) {
      throw unreadable();
    }
    if ((start as number) < 0) throw unreadable();
    // Texts of one author are read as one: a value found across two of them is two values.
    for (const value of slice(start as number, end as number).split(TEXT_SEPARATOR)) {
      if (value !== '') entities.push({ value, type });
    }
  }
  return entities;
}

function distinctEntities(entities: GuardrailEntity[]): GuardrailEntity[] {
  const seen = new Map<string, GuardrailEntity>();
  for (const entity of entities) seen.set(`${entity.type}\u0000${entity.value}`, entity);
  return [...seen.values()];
}

export async function checkWithPresidio(args: GuardrailClientArgs): Promise<GuardrailCheckResult> {
  const url = `${withoutTrailingSlash(args.settings.baseUrl ?? '')}/analyze`;
  const language = args.settings.language || 'en';
  const scoreThreshold = numberSetting(args.settings.scoreThreshold, DEFAULT_SCORE_THRESHOLD, 0, 1);
  if (scoreThreshold === null) throw new GuardrailCheckError('invalid_settings');
  const analyze = async (text: string): Promise<GuardrailEntity[]> => {
    const answer = await postJson({
      fetchFn: args.fetchFn,
      url,
      body: { text, language, score_threshold: scoreThreshold },
      signal: args.signal,
    });
    return presidioEntities(text, answer);
  };

  const found = await mapInBatches(args.input.texts, PARALLEL_TEXTS, analyze);
  const entities = distinctEntities(found.flat());
  return {
    flagged: entities.length > 0,
    categories: cleanCategories(entities.map((entity) => entity.type)),
    entities,
  };
}
