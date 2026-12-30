import { createHash } from 'crypto';
import type {
  GuardrailCheckProviderId,
  GuardrailCheckResult,
  GuardrailEntity,
} from 'manifest-shared';
import { cleanCategories } from './clients/guardrail-http';
import { splitTextOverlapping } from './clients/text-chunks';
import {
  GuardrailCheckError,
  type GuardrailCheckInput,
  type GuardrailTextRole,
} from './guardrail-check.types';

/** What one call to a service carries, and how many calls run at the same time. */
export interface CheckLimits {
  /** Characters the service reads in one text. */
  textChars: number;
  /** Texts one call carries. */
  callTexts: number;
  /** Characters one call carries, all its texts together. */
  callChars: number;
  parallel: number;
}

/**
 * What each service reads in one call. A text longer than `textChars` is
 * checked in several windows: nothing a caller sends is left unread.
 */
export const CHECK_LIMITS: Readonly<Record<GuardrailCheckProviderId, CheckLimits>> = {
  presidio: { textChars: 20_000, callTexts: 1, callChars: 20_000, parallel: 8 },
  lakera_guard: { textChars: 20_000, callTexts: 32, callChars: 40_000, parallel: 4 },
  bedrock_guardrails: { textChars: 20_000, callTexts: 16, callChars: 24_000, parallel: 4 },
  openai_moderation: { textChars: 20_000, callTexts: 32, callChars: 40_000, parallel: 4 },
  // A model reads the texts of one call as one message.
  llama_guard: { textChars: 12_000, callTexts: 64, callChars: 12_000, parallel: 4 },
  gpt_oss_safeguard: { textChars: 12_000, callTexts: 64, callChars: 12_000, parallel: 4 },
  // Azure reads 10,000 characters in a text, and in the documents of a call.
  azure_content_safety: { textChars: 10_000, callTexts: 1, callChars: 10_000, parallel: 4 },
  azure_prompt_shields: { textChars: 9_900, callTexts: 5, callChars: 9_900, parallel: 4 },
  // The model reads 512 tokens: about 1,500 characters.
  prompt_guard: { textChars: 1_500, callTexts: 1, callChars: 1_500, parallel: 4 },
};

/** Most calls one check makes. A request that needs more is `too_long`. */
export const CHECK_MAX_CALLS = 64;
/** Most characters one check reads at all. */
export const CHECK_MAX_CHARS = 4_000_000;
/** Most values one check answers. */
export const CHECK_MAX_ENTITIES = 5_000;
const OVERLAP_CHARS = 200;
/** Between two texts of the same author read as one. */
export const TEXT_SEPARATOR = '\n\n';

export interface CheckPiece {
  text: string;
  role: GuardrailTextRole;
}

function defaultRole(phase: GuardrailCheckInput['phase']): GuardrailTextRole {
  return phase === 'request' ? 'user' : 'assistant';
}

/**
 * The texts of a check as one text per run of the same author, in order.
 * A value split over two parts of a message is whole again, and a request
 * made of thousands of small texts costs no more calls than its size.
 */
export function joinedTexts(input: GuardrailCheckInput): CheckPiece[] {
  const fallback = defaultRole(input.phase);
  const runs: Array<{ role: GuardrailTextRole; texts: string[] }> = [];
  let chars = 0;
  input.texts.forEach((text, index) => {
    if (typeof text !== 'string' || text.trim() === '') return;
    chars += text.length;
    if (chars > CHECK_MAX_CHARS) throw new GuardrailCheckError('too_long');
    const role = input.roles?.[index] ?? fallback;
    const last = runs[runs.length - 1];
    if (last?.role === role) last.texts.push(text);
    else runs.push({ role, texts: [text] });
  });
  return runs.map((run) => ({ role: run.role, text: run.texts.join(TEXT_SEPARATOR) }));
}

/** The calls that read every text within the limits of a service, in order. */
export function planCalls(input: GuardrailCheckInput, limits: CheckLimits): CheckPiece[][] {
  const overlap = Math.min(OVERLAP_CHARS, Math.floor(limits.textChars / 5));
  const calls: CheckPiece[][] = [];
  let current: CheckPiece[] = [];
  let chars = 0;
  for (const { role, text } of joinedTexts(input)) {
    for (const window of splitTextOverlapping(text, limits.textChars, overlap)) {
      const full = current.length === limits.callTexts || chars + window.length > limits.callChars;
      if (full && current.length > 0) {
        calls.push(current);
        current = [];
        chars = 0;
      }
      current.push({ role, text: window });
      chars += window.length;
    }
  }
  if (current.length > 0) calls.push(current);
  return calls;
}

/**
 * What names one call: the connection as it is set now, and what is sent.
 * A digest, so the cache of verdicts never holds a text.
 */
export function callDigest(scope: string, context: string, call: readonly CheckPiece[]): string {
  const hash = createHash('sha256').update(scope).update('\u0000').update(context);
  for (const piece of call) hash.update(`\u0000${piece.role}\u0000`).update(piece.text);
  return hash.digest('base64');
}

function distinctEntities(entities: GuardrailEntity[]): GuardrailEntity[] {
  const seen = new Map<string, GuardrailEntity>();
  for (const entity of entities) {
    if (seen.size >= CHECK_MAX_ENTITIES) break;
    seen.set(`${entity.type}\u0000${entity.value}`, entity);
  }
  return [...seen.values()];
}

/** One verdict for the verdicts of every call. */
export function mergeResults(results: readonly GuardrailCheckResult[]): GuardrailCheckResult {
  return {
    flagged: results.some((result) => result.flagged),
    categories: cleanCategories(results.flatMap((result) => result.categories)),
    entities: distinctEntities(results.flatMap((result) => result.entities)),
  };
}

/** A verdict that found nothing: the only kind that is remembered. */
export function isClean(result: GuardrailCheckResult): boolean {
  return !result.flagged && result.categories.length === 0 && result.entities.length === 0;
}
