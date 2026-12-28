/**
 * Request and response format of Shieldstral, Mistral's yes/no classifier,
 * as documented on its model card. The policy is a plain question asked at
 * request time; the answer is one token whose log-probabilities give a score.
 *
 * Any OpenAI-compatible model works with the same request: one that returns
 * no log-probabilities is read from the text of its answer instead.
 */

/** Fixed system message, verbatim from the model card. */
export const CLASSIFIER_SYSTEM_PROMPT =
  'Judge whether the Document meets the requirements based on the Query and the Instruction provided. Note that the answer can only be "yes" or "no".';

const YES_TOKENS = new Set(['yes', 'yes.', '"yes"', "'yes'"]);
const NO_TOKENS = new Set(['no', 'no.', '"no"', "'no'"]);
/** Log-probability assumed for an answer missing from the top candidates. */
const MISSING_LOGPROB = -10;

export interface ClassifierRequest extends Record<string, unknown> {
  model: string;
  messages: { role: 'system' | 'user'; content: string }[];
  max_tokens: number;
  temperature: number;
  logprobs: boolean;
  top_logprobs: number;
  stream: boolean;
}

export function buildClassifierRequest(
  model: string,
  instruction: string,
  question: string,
  message: string,
): ClassifierRequest {
  const content = `<Instruct>: ${instruction}\n\n<Query>: ${question}\n\n<Document>: ${message}`;
  return {
    model,
    messages: [
      { role: 'system', content: CLASSIFIER_SYSTEM_PROMPT },
      { role: 'user', content },
    ],
    max_tokens: 1,
    temperature: 0,
    logprobs: true,
    top_logprobs: 20,
    stream: false,
  };
}

/**
 * The same question for a model that refuses the request above (no
 * log-probabilities, or a reasoning model that needs room before it answers):
 * the answer is read from its text, as a plain yes or no.
 */
export function buildPlainClassifierRequest(
  model: string,
  instruction: string,
  question: string,
  message: string,
): Record<string, unknown> {
  const { messages } = buildClassifierRequest(model, instruction, question, message);
  return { model, messages, max_tokens: 300, temperature: 0, stream: false };
}

function asRecord(value: unknown): Record<string, unknown> | undefined {
  return value && typeof value === 'object' ? (value as Record<string, unknown>) : undefined;
}

function firstChoice(json: unknown): Record<string, unknown> | undefined {
  const choices = asRecord(json)?.choices;
  return Array.isArray(choices) ? asRecord(choices[0]) : undefined;
}

/** Top candidates for the first generated token, or undefined when not returned. */
function firstTokenCandidates(choice: Record<string, unknown>): unknown[] | undefined {
  const content = asRecord(choice.logprobs)?.content;
  const first = Array.isArray(content) ? asRecord(content[0]) : undefined;
  return Array.isArray(first?.top_logprobs) ? first.top_logprobs : undefined;
}

/** Softmax over the best "yes" and "no" candidates, as the model card computes it. */
function scoreFromCandidates(candidates: unknown[]): number | undefined {
  let yes = MISSING_LOGPROB;
  let no = MISSING_LOGPROB;
  let answered = false;
  for (const candidate of candidates) {
    const entry = asRecord(candidate);
    if (typeof entry?.token !== 'string' || typeof entry.logprob !== 'number') continue;
    const token = entry.token.trim().toLowerCase();
    if (YES_TOKENS.has(token)) yes = Math.max(yes, entry.logprob);
    else if (NO_TOKENS.has(token)) no = Math.max(no, entry.logprob);
    else continue;
    answered = true;
  }
  if (!answered) return undefined;
  return Math.exp(yes) / (Math.exp(yes) + Math.exp(no));
}

/** "Yes" or "no" as the first word, alone or followed by an explanation. */
const TEXT_ANSWER_RE = /^["'*]*(yes|no)(?=$|[\s"'*.,;:!)\u2013\u2014])/;
/** Openings that look like an answer and are not one: "yes and no", "no idea". */
const UNDECIDED_RE = /^["'*]*(?:yes (?:and|or) no|no (?:idea|clue|opinion|way to))\b/;

function scoreFromText(choice: Record<string, unknown>): number | undefined {
  const content = asRecord(choice.message)?.content;
  if (typeof content !== 'string') return undefined;
  const answer = content.trim().toLowerCase();
  const verdict = UNDECIDED_RE.test(answer) ? undefined : TEXT_ANSWER_RE.exec(answer)?.[1];
  if (verdict === undefined) return undefined;
  return verdict === 'yes' ? 1 : 0;
}

/**
 * Probability that the answer is "yes", from a Chat Completions response:
 * a softmax over the best "yes" and "no" candidates of the first token.
 * Throws `unreadable` when the response holds no usable answer.
 */
export function scoreFromChatCompletion(json: unknown): number {
  const choice = firstChoice(json);
  if (choice) {
    const candidates = firstTokenCandidates(choice);
    const fromLogprobs = candidates ? scoreFromCandidates(candidates) : undefined;
    const score = fromLogprobs ?? scoreFromText(choice);
    if (score !== undefined) return score;
  }
  throw new Error('unreadable');
}
