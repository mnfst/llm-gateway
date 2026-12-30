import type {
  DecisionAnswer,
  DecisionChoiceQuestion,
  DecisionQuestion,
  DecisionScoreQuestion,
} from 'manifest-shared';
import { isRecord, unreadable } from '../../clients/guardrail-http';
import { readNumber } from './decision-read';

/**
 * The format Gemini Decisions and TypeSafe's System One share: questions and
 * answers are maps keyed by name, a yes/no question is a `noul`, and the
 * options of a choice and the levels of a score are its `criteria`.
 */
export interface MapQuestion {
  type: 'noul' | 'choice' | 'score';
  instructions: string;
  /** Choice: option → description. Score: one line per level, from index 0. */
  criteria?: Record<string, string> | string[];
}

export interface QuestionMap {
  questions: Record<string, MapQuestion>;
  /** The key of each question, in the order of the request. */
  keys: string[];
}

function mapQuestion(question: DecisionQuestion): MapQuestion {
  const { instructions } = question;
  if (question.type === 'predicate') return { type: 'noul', instructions };
  if (question.type === 'choice') {
    // Keys are text: a boolean option travels as `true` or `false`.
    const options = question.choices.map((choice) => [
      String(choice.value),
      choice.description ?? '',
    ]);
    return { type: 'choice', instructions, criteria: Object.fromEntries(options) };
  }
  const criteria = question.levels.map((level) =>
    level.description ? `${level.label}: ${level.description}` : level.label,
  );
  return { type: 'score', instructions, criteria };
}

/** The questions as a map. An unnamed one gets a key no question is named: `q1`, `q2`… */
export function toQuestionMap(questions: readonly DecisionQuestion[]): QuestionMap {
  const taken = new Set(questions.map((question) => question.name).filter(Boolean));
  let counter = 0;
  const keys = questions.map((question) => {
    if (question.name) return question.name;
    do counter += 1;
    while (taken.has(`q${counter}`));
    return `q${counter}`;
  });
  const entries = questions.map((question, index) => [keys[index], mapQuestion(question)]);
  return { questions: Object.fromEntries(entries), keys };
}

function confidenceOf(answer: Record<string, unknown>): { confidence?: number } {
  const confidence = readNumber(answer.confidence);
  return confidence === null ? {} : { confidence };
}

/** The probability a map gives a key; 0 when it leaves it out. */
function probabilityAt(map: Record<string, unknown>, key: string): number {
  return (Object.hasOwn(map, key) ? readNumber(map[key]) : null) ?? 0;
}

function choiceAnswer(
  answer: Record<string, unknown>,
  question: DecisionChoiceQuestion,
  name: string | null,
): DecisionAnswer {
  const picked = question.choices.find((choice) => String(choice.value) === answer.choice);
  if (!picked) throw unreadable();
  const map = answer.probabilities;
  const probabilities = isRecord(map)
    ? question.choices.map(({ value }) => ({
        value,
        probability: probabilityAt(map, String(value)),
      }))
    : undefined;
  return {
    type: 'choice',
    name,
    choice: picked.value,
    ...confidenceOf(answer),
    ...(probabilities ? { probabilities } : {}),
  };
}

function scoreAnswer(
  answer: Record<string, unknown>,
  question: DecisionScoreQuestion,
  name: string | null,
): DecisionAnswer {
  const score = readNumber(answer.score);
  if (score === null) throw unreadable();
  const map = answer.probabilities;
  const probabilities = isRecord(map)
    ? question.levels.map(({ label }, value) => ({
        value,
        label,
        probability: probabilityAt(map, String(value)),
      }))
    : undefined;
  return {
    type: 'score',
    name,
    score,
    ...confidenceOf(answer),
    ...(probabilities ? { probabilities } : {}),
  };
}

function mapAnswer(answer: unknown, question: DecisionQuestion): DecisionAnswer {
  const name = question.name ?? null;
  if (answer === undefined || answer === null) return { type: 'refusal', name };
  if (!isRecord(answer)) throw unreadable();
  if (answer.type === 'refusal') return { type: 'refusal', name };
  if (question.type === 'predicate') {
    const probability = readNumber(answer.noul);
    if (answer.type !== 'noul' || probability === null) throw unreadable();
    return { type: 'predicate', name, probability };
  }
  if (answer.type !== question.type) throw unreadable();
  return question.type === 'choice'
    ? choiceAnswer(answer, question, name)
    : scoreAnswer(answer, question, name);
}

/**
 * The answers of a map, in the order of the questions and in the Decisions
 * format. A question the map does not answer is a refusal.
 */
export function fromAnswerMap(
  questions: readonly DecisionQuestion[],
  keys: readonly string[],
  answers: unknown,
): DecisionAnswer[] {
  if (!isRecord(answers)) throw unreadable();
  return questions.map((question, index) =>
    mapAnswer(Object.hasOwn(answers, keys[index]) ? answers[keys[index]] : undefined, question),
  );
}
