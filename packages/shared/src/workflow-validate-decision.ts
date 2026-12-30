import { DECISION_PROVIDER_IDS } from './guardrail-types';
import {
  WORKFLOW_DECISION_CHOICE_RE,
  WORKFLOW_DECISION_KINDS,
  WORKFLOW_DECISION_LIMITS,
  WORKFLOW_DECISION_PLACES,
  WORKFLOW_READS,
  WORKFLOW_DECISION_UNSURE,
  decisionPorts,
  type WorkflowDecisionChoice,
  type WorkflowDecisionRef,
  type WorkflowDecisionSettings,
} from './workflow-decision';
import {
  WORKFLOW_LIMITS,
  asRecord,
  clampNumber,
  fail,
  oneOf,
  text,
} from './workflow-validate-helpers';

type Raw = Record<string, unknown>;

function parseRef(value: unknown, what: string): WorkflowDecisionRef | null {
  if (value === undefined || value === null) return null;
  const raw = asRecord(value, `${what} decision model`);
  const { timeoutMin, timeoutMax, timeoutDefault, model } = WORKFLOW_DECISION_LIMITS;
  const id = text(raw.id, WORKFLOW_LIMITS.value, `${what} decision model`);
  if (id === '') fail(`${what} decision model is missing`);
  return {
    id,
    provider: oneOf(raw.provider, DECISION_PROVIDER_IDS, `${what} decision model provider`),
    model: text(raw.model, model, `${what} model`) || null,
    timeoutMs: Math.round(clampNumber(raw.timeoutMs, timeoutMin, timeoutMax, timeoutDefault)),
  };
}

function parseChoices(value: unknown, what: string): WorkflowDecisionChoice[] {
  if (!Array.isArray(value)) return [];
  const { choices: max, description } = WORKFLOW_DECISION_LIMITS;
  if (value.length > max) fail(`${what}: at most ${max} options`);
  const choices = value.map((entry) => {
    const raw = asRecord(entry, `${what} option`);
    const name = text(raw.value, WORKFLOW_LIMITS.value, `${what} option`).toLowerCase();
    if (!WORKFLOW_DECISION_CHOICE_RE.test(name) || name === WORKFLOW_DECISION_UNSURE) {
      fail(`${what}: "${name}" is not a valid option name (a-z, 0-9, "-" and "_")`);
    }
    return { value: name, description: text(raw.description, description, `${what} option`) };
  });
  if (new Set(choices.map((choice) => choice.value)).size !== choices.length) {
    fail(`${what}: two options share a name`);
  }
  return choices;
}

/** The settings of a Decision step, checked and with the defaults filled in. */
export function parseDecisionSettings(raw: Raw, what: string): WorkflowDecisionSettings {
  const limits = WORKFLOW_DECISION_LIMITS;
  const yesAt = clampNumber(raw.yesAt, 0, 1, limits.yesAtDefault);
  return {
    decision: parseRef(raw.decision, what),
    place:
      raw.place === undefined
        ? 'request'
        : oneOf(raw.place, WORKFLOW_DECISION_PLACES, `${what} place`),
    reads: raw.reads === undefined ? 'latest' : oneOf(raw.reads, WORKFLOW_READS, `${what} scope`),
    kind: oneOf(raw.kind, WORKFLOW_DECISION_KINDS, `${what} question type`),
    instructions: text(raw.instructions, limits.instructions, `${what} question`),
    yesAt,
    // "No" can never start above "yes": the two would overlap.
    noBelow: Math.min(yesAt, clampNumber(raw.noBelow, 0, 1, limits.noBelowDefault)),
    choices: parseChoices(raw.choices, what),
    minConfidence: clampNumber(raw.minConfidence, 0, 1, limits.minConfidenceDefault),
    message: text(raw.message, WORKFLOW_LIMITS.text, `${what} message`),
    reviewMessage: text(raw.reviewMessage, WORKFLOW_LIMITS.text, `${what} review message`),
  };
}

/** The branches of a Decision step read from a saved workflow: only the ones it has now. */
export function parseDecisionOutputs(
  value: unknown,
  settings: WorkflowDecisionSettings,
): Record<string, string | null> {
  const raw = value && typeof value === 'object' ? (value as Raw) : {};
  const outputs: Record<string, string | null> = {};
  for (const port of decisionPorts(settings)) {
    const target = Object.hasOwn(raw, port) ? raw[port] : null;
    outputs[port] = typeof target === 'string' && target !== '' ? target : null;
  }
  return outputs;
}
