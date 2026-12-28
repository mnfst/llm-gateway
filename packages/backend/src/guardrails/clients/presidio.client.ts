import type { GuardrailCheckResult, GuardrailEntity } from 'manifest-shared';
import type { GuardrailClientArgs } from '../guardrail-check.types';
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
const SURROGATE = /[\uD800-\uDFFF]/;

/**
 * Presidio counts in Unicode characters (Python), JavaScript in UTF-16 units:
 * the two differ as soon as a text holds an emoji.
 */
function sliceCharacters(text: string, start: number, end: number): string {
  if (!SURROGATE.test(text)) return text.slice(start, end);
  return Array.from(text).slice(start, end).join('');
}

/** The values Presidio found in one text. */
export function presidioEntities(text: string, answer: unknown): GuardrailEntity[] {
  if (!Array.isArray(answer)) throw unreadable();
  const entities: GuardrailEntity[] = [];
  for (const item of answer as unknown[]) {
    if (!isRecord(item)) throw unreadable();
    const { entity_type: type, start, end } = item;
    if (typeof type !== 'string' || !Number.isInteger(start) || !Number.isInteger(end)) {
      throw unreadable();
    }
    if ((start as number) < 0) throw unreadable();
    const value = sliceCharacters(text, start as number, end as number);
    if (value !== '') entities.push({ value, type });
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
  const scoreThreshold = Number(args.settings.scoreThreshold) || DEFAULT_SCORE_THRESHOLD;
  const analyze = async (text: string): Promise<GuardrailEntity[]> => {
    const answer = await postJson({
      fetchFn: args.fetchFn,
      url,
      body: { text, language, score_threshold: scoreThreshold },
      signal: args.signal,
    });
    return presidioEntities(text, answer);
  };

  const found: GuardrailEntity[] = [];
  const { texts } = args.input;
  for (let from = 0; from < texts.length; from += PARALLEL_TEXTS) {
    const batch = await Promise.all(texts.slice(from, from + PARALLEL_TEXTS).map(analyze));
    found.push(...batch.flat());
  }
  const entities = distinctEntities(found);
  return {
    flagged: entities.length > 0,
    categories: cleanCategories(entities.map((entity) => entity.type)),
    entities,
  };
}
