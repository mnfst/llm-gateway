import type {
  DecisionAnswer,
  DecisionChoiceAnswer,
  DecisionQuestion,
  DecisionRequest,
  DecisionResponse,
  DecisionScoreAnswer,
} from 'manifest-shared';
import { GuardrailCheckError } from '../../guardrail-check.types';
import { isRecord, postJson, unreadable, withoutTrailingSlash } from '../../clients/guardrail-http';
import type { DecisionClient, DecisionClientArgs } from './decision-client.types';
import { readModel, readNumber, readUsage } from './decision-read';

export const OPENAI_DECISIONS_URL = 'https://api.openai.com/v1/decisions';
export const VERCEL_DECISIONS_URL = 'https://ai-gateway.vercel.sh/v1/decisions';

type ChoiceProbabilities = NonNullable<DecisionChoiceAnswer['probabilities']>;
type ScoreProbabilities = NonNullable<DecisionScoreAnswer['probabilities']>;

const isChoiceValue = (value: unknown): value is string | boolean =>
  typeof value === 'string' || typeof value === 'boolean';

/** Only when the model gave one. */
function confidenceOf(answer: Record<string, unknown>): { confidence?: number } {
  const confidence = readNumber(answer.confidence);
  return confidence === null ? {} : { confidence };
}

function choiceProbabilities(value: unknown): { probabilities?: ChoiceProbabilities } {
  if (!Array.isArray(value)) return {};
  const probabilities: ChoiceProbabilities = [];
  for (const item of value as unknown[]) {
    const probability = isRecord(item) ? readNumber(item.probability) : null;
    if (!isRecord(item) || !isChoiceValue(item.value) || probability === null) throw unreadable();
    probabilities.push({ value: item.value, probability });
  }
  return { probabilities };
}

function scoreProbabilities(value: unknown): { probabilities?: ScoreProbabilities } {
  if (!Array.isArray(value)) return {};
  const probabilities: ScoreProbabilities = [];
  for (const item of value as unknown[]) {
    const level = isRecord(item) ? readNumber(item.value) : null;
    const probability = isRecord(item) ? readNumber(item.probability) : null;
    if (!isRecord(item) || level === null || probability === null) throw unreadable();
    const label = typeof item.label === 'string' ? item.label : '';
    probabilities.push({ value: level, label, probability });
  }
  return { probabilities };
}

/** One answer of the Decisions format, for the question of its slot. */
export function readDecisionAnswer(answer: unknown, question: DecisionQuestion): DecisionAnswer {
  if (!isRecord(answer)) throw unreadable();
  const name = typeof answer.name === 'string' ? answer.name : null;
  if (answer.type === 'refusal') return { type: 'refusal', name };
  if (answer.type !== question.type) throw unreadable();
  if (answer.type === 'predicate') {
    const probability = readNumber(answer.probability);
    if (probability === null) throw unreadable();
    return { type: 'predicate', name, probability };
  }
  if (answer.type === 'choice') {
    if (!isChoiceValue(answer.choice)) throw unreadable();
    return {
      type: 'choice',
      name,
      choice: answer.choice,
      ...confidenceOf(answer),
      ...choiceProbabilities(answer.probabilities),
    };
  }
  const score = readNumber(answer.score);
  if (score === null) throw unreadable();
  return {
    type: 'score',
    name,
    score,
    ...confidenceOf(answer),
    ...scoreProbabilities(answer.probabilities),
  };
}

/** A response in the Decisions format: one answer per question, in their order. */
export function readDecisionResponse(answer: unknown, request: DecisionRequest): DecisionResponse {
  if (!isRecord(answer) || !Array.isArray(answer.answers)) throw unreadable();
  const answers: unknown[] = answer.answers;
  if (answers.length !== request.questions.length) throw unreadable();
  const usage = isRecord(answer.usage) ? answer.usage : {};
  return {
    model: readModel(answer.model, request.model),
    answers: request.questions.map((question, index) =>
      readDecisionAnswer(answers[index], question),
    ),
    usage: readUsage(usage.input_tokens, usage.output_tokens, usage.total_tokens),
  };
}

async function askDecisionsEndpoint(
  args: DecisionClientArgs,
  url: string,
): Promise<DecisionResponse> {
  const { model, input, questions } = args.request;
  const answer = await postJson({
    fetchFn: args.fetchFn,
    url,
    apiKey: args.apiKey,
    body: { model, input, questions },
    signal: args.signal,
  });
  return readDecisionResponse(answer, args.request);
}

/** A service that cannot be called without a key. */
function withKey(url: string): DecisionClient {
  return async (args) => {
    if (!args.apiKey) throw new GuardrailCheckError('invalid_settings');
    return askDecisionsEndpoint(args, url);
  };
}

export const askOpenAiDecisions: DecisionClient = withKey(OPENAI_DECISIONS_URL);
export const askVercelAiGateway: DecisionClient = withKey(VERCEL_DECISIONS_URL);

/** Any endpoint that speaks the Decisions format; its key is optional. */
export const askCompatibleDecisions: DecisionClient = async (args) => {
  const baseUrl = withoutTrailingSlash(args.settings.baseUrl ?? '');
  if (baseUrl === '') throw new GuardrailCheckError('invalid_settings');
  return askDecisionsEndpoint(args, `${baseUrl}/decisions`);
};
