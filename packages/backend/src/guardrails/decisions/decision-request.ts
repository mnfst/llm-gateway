import {
  DECISION_LIMITS,
  DECISION_QUESTION_TYPES,
  type DecisionChoice,
  type DecisionInput,
  type DecisionInputMessage,
  type DecisionInputPart,
  type DecisionLevel,
  type DecisionQuestion,
  type DecisionQuestionType,
  type DecisionRequest,
} from 'manifest-shared';
import { isPlainObject } from '../guardrail-input';

/** A body `POST /v1/decisions` refuses, with the field in fault. */
export class DecisionRequestError extends Error {
  constructor(
    message: string,
    readonly param: string,
  ) {
    super(message);
    this.name = 'DecisionRequestError';
  }
}

function fail(message: string, param: string): never {
  throw new DecisionRequestError(message, param);
}

function text(value: unknown, param: string): string {
  if (typeof value !== 'string' || value.trim() === '') fail(`${param} must be a text`, param);
  return value as string;
}

function optionalText(value: unknown, param: string): { description?: string } {
  if (value === undefined || value === null) return {};
  if (typeof value !== 'string') fail(`${param} must be a text`, param);
  return { description: value as string };
}

function list(value: unknown, param: string, min: number, max: number): unknown[] {
  if (!Array.isArray(value) || value.length < min || value.length > max) {
    fail(`${param} must be a list of ${min} to ${max} items`, param);
  }
  return value as unknown[];
}

function record(value: unknown, param: string): Record<string, unknown> {
  if (!isPlainObject(value)) fail(`${param} must be an object`, param);
  return value as Record<string, unknown>;
}

function parsePart(value: unknown, param: string): DecisionInputPart {
  const part = record(value, param);
  if (part.type === 'input_text') {
    if (typeof part.text !== 'string') fail(`${param}.text must be a text`, `${param}.text`);
    return { type: 'input_text', text: part.text as string };
  }
  if (part.type === 'input_json') {
    if (part.data === undefined) fail(`${param}.data is required`, `${param}.data`);
    return { type: 'input_json', data: part.data };
  }
  if (part.type === 'input_image') {
    const image: DecisionInputPart = {
      type: 'input_image',
      image_url: text(part.image_url, `${param}.image_url`),
    };
    if (typeof part.detail === 'string') image.detail = part.detail;
    return image;
  }
  return fail(`${param}.type must be input_text, input_json or input_image`, `${param}.type`);
}

function parseMessage(value: unknown, param: string): DecisionInputMessage {
  const message = record(value, param);
  const role = text(message.role, `${param}.role`);
  const content = message.content;
  if (typeof content === 'string') return { role, content };
  if (!Array.isArray(content) || content.length === 0) {
    fail(`${param}.content must be a text or a list of parts`, `${param}.content`);
  }
  const parts = (content as unknown[]).map((part, index) =>
    parsePart(part, `${param}.content[${index}]`),
  );
  return { role, content: parts };
}

function partChars(part: DecisionInputPart): number {
  if (part.type === 'input_text') return part.text.length;
  return part.type === 'input_json' ? JSON.stringify(part.data).length : 0;
}

/** Characters of text in an input; a JSON part counts as it is serialised, an image for nothing. */
export function decisionInputChars(input: DecisionInput): number {
  if (typeof input === 'string') return input.length;
  let chars = 0;
  for (const { content } of input) {
    if (typeof content === 'string') chars += content.length;
    else for (const part of content) chars += partChars(part);
  }
  return chars;
}

function parseInput(value: unknown): DecisionInput {
  let input: DecisionInput;
  if (typeof value === 'string') {
    if (value.trim() === '') fail('input must not be empty', 'input');
    input = value;
  } else {
    if (!Array.isArray(value) || value.length === 0) {
      fail('input must be a text or a list of messages', 'input');
    }
    input = (value as unknown[]).map((message, index) => parseMessage(message, `input[${index}]`));
  }
  if (decisionInputChars(input) > DECISION_LIMITS.input) {
    fail(`input holds at most ${DECISION_LIMITS.input} characters of text`, 'input');
  }
  return input;
}

function parseChoices(value: unknown, param: string): DecisionChoice[] {
  const seen = new Set<string | boolean>();
  return list(value, param, 1, DECISION_LIMITS.choices).map((item, index) => {
    const at = `${param}[${index}]`;
    const choice = record(item, at);
    const choiceValue = choice.value;
    const valid =
      typeof choiceValue === 'boolean' || (typeof choiceValue === 'string' && choiceValue !== '');
    if (!valid) fail(`${at}.value must be a text or a boolean`, `${at}.value`);
    if (seen.has(choiceValue as string | boolean)) {
      fail(`${at}.value is used by another choice`, `${at}.value`);
    }
    seen.add(choiceValue as string | boolean);
    return {
      value: choiceValue as string | boolean,
      ...optionalText(choice.description, `${at}.description`),
    };
  });
}

function parseLevels(value: unknown, param: string): DecisionLevel[] {
  return list(value, param, 2, DECISION_LIMITS.levels).map((item, index) => {
    const at = `${param}[${index}]`;
    const level = record(item, at);
    return {
      label: text(level.label, `${at}.label`),
      ...optionalText(level.description, `${at}.description`),
    };
  });
}

function parseQuestionName(value: unknown, param: string, taken: Set<string>): { name?: string } {
  if (value === undefined || value === null) return {};
  const name = text(value, param);
  if (name.length > DECISION_LIMITS.name) {
    fail(`${param} holds at most ${DECISION_LIMITS.name} characters`, param);
  }
  if (taken.has(name)) fail(`${param} is the name of another question`, param);
  taken.add(name);
  return { name };
}

function parseQuestion(value: unknown, param: string, taken: Set<string>): DecisionQuestion {
  const question = record(value, param);
  const type = question.type as DecisionQuestionType;
  if (!DECISION_QUESTION_TYPES.includes(type)) {
    fail(`${param}.type must be ${DECISION_QUESTION_TYPES.join(', ')}`, `${param}.type`);
  }
  const instructions = text(question.instructions, `${param}.instructions`);
  if (instructions.length > DECISION_LIMITS.instructions) {
    fail(
      `${param}.instructions holds at most ${DECISION_LIMITS.instructions} characters`,
      `${param}.instructions`,
    );
  }
  const base = { ...parseQuestionName(question.name, `${param}.name`, taken), instructions };
  if (type === 'choice') {
    return { ...base, type, choices: parseChoices(question.choices, `${param}.choices`) };
  }
  if (type === 'score') {
    return { ...base, type, levels: parseLevels(question.levels, `${param}.levels`) };
  }
  return { ...base, type };
}

/**
 * The request of a body, with the fields of the Decisions format only.
 * Throws a `DecisionRequestError` that names the field in fault.
 */
export function parseDecisionRequest(body: unknown): DecisionRequest {
  if (!isPlainObject(body)) throw new DecisionRequestError('Send a JSON object', 'body');
  const model = text(body.model, 'model').trim();
  const input = parseInput(body.input);
  const taken = new Set<string>();
  const questions = list(body.questions, 'questions', 1, DECISION_LIMITS.questions).map(
    (question, index) => parseQuestion(question, `questions[${index}]`, taken),
  );
  return { model, input, questions };
}
