import {
  WORKFLOW_DECISION_CHOICE_RE,
  WORKFLOW_DECISION_LIMITS,
  WORKFLOW_DECISION_UNSURE,
  decisionPorts,
  type WorkflowDecisionChoice,
  type WorkflowDecisionKind,
  type WorkflowDecisionNode,
  type WorkflowDecisionSettings,
} from 'manifest-shared';

/**
 * Changes to a Decision step made in its form. The branches of the step follow
 * its question, so a change of kind or of options also says what its outputs
 * become: `parseDecisionOutputs` on the server keeps the same ones.
 */
export type DecisionPatch = Partial<WorkflowDecisionNode>;

type Ports = Pick<WorkflowDecisionSettings, 'place' | 'kind' | 'choices'>;

/** An option that changed name: its branch keeps what it was connected to. */
export interface RenamedChoice {
  from: string;
  to: string;
}

/**
 * The outputs of a step once its branches are `next`: a branch that still
 * exists keeps its connection, a new one starts open, the others are dropped.
 */
export function decisionOutputs(
  node: Pick<WorkflowDecisionNode, 'outputs'>,
  next: Ports,
  renamed?: RenamedChoice,
): Record<string, string | null> {
  const outputs: Record<string, string | null> = {};
  for (const port of decisionPorts(next)) {
    const from = renamed && port === renamed.to ? renamed.from : port;
    // `hasOwn`: "constructor" is a valid option name, and every object has one.
    outputs[port] = Object.hasOwn(node.outputs, from) ? (node.outputs[from] ?? null) : null;
  }
  return outputs;
}

/** The options a yes or no question becomes: its two answers, so their branches stay. */
const YES_NO_CHOICES: WorkflowDecisionChoice[] = [
  { value: 'yes', description: '' },
  { value: 'no', description: '' },
];

/**
 * Another type of answer. A question that had no options starts with "yes"
 * and "no", so what its branches led to stays connected; a branch keeps its
 * steps whenever the other type has one of the same name.
 */
export function withKind(node: WorkflowDecisionNode, kind: WorkflowDecisionKind): DecisionPatch {
  if (kind === 'choice' && node.choices.length === 0) {
    const choices = YES_NO_CHOICES.map((choice) => ({ ...choice }));
    return { kind, choices, outputs: decisionOutputs(node, { ...node, kind, choices }) };
  }
  return { kind, outputs: decisionOutputs(node, { ...node, kind }) };
}

export function withChoices(
  node: WorkflowDecisionNode,
  choices: WorkflowDecisionChoice[],
  renamed?: RenamedChoice,
): DecisionPatch {
  return { choices, outputs: decisionOutputs(node, { ...node, choices }, renamed) };
}

/** What is typed as the name of an option, as it is kept: lower case, spaces as dashes. */
export function normalizeChoiceName(text: string): string {
  return text.trimStart().toLowerCase().replace(/\s+/g, '-');
}

/** Why a name cannot be the option at `index`, or null when it can. */
export function choiceNameProblem(
  name: string,
  choices: readonly WorkflowDecisionChoice[],
  index: number,
): string | null {
  if (name === '') return 'Give this option a name.';
  if (name === WORKFLOW_DECISION_UNSURE) {
    return '"unsure" is the branch taken on a doubt. Pick another name.';
  }
  if (!WORKFLOW_DECISION_CHOICE_RE.test(name)) {
    return 'Use lower-case letters, digits, "-" and "_": 32 at most, starting with a letter or a digit.';
  }
  if (choices.some((choice, at) => at !== index && choice.value === name)) {
    return 'Another option has this name.';
  }
  return null;
}

/** A name no option has yet, for a new one: option-1, option-2… */
export function nextChoiceName(choices: readonly WorkflowDecisionChoice[]): string {
  const taken = new Set(choices.map((choice) => choice.value));
  let number = choices.length + 1;
  while (taken.has(`option-${number}`)) number += 1;
  return `option-${number}`;
}

export function canAddChoice(choices: readonly WorkflowDecisionChoice[]): boolean {
  return choices.length < WORKFLOW_DECISION_LIMITS.choices;
}

/** A probability from 0 to 1 as a whole percentage. */
export function toPercent(value: number): number {
  return Math.round(Math.min(1, Math.max(0, value)) * 100);
}

export function fromPercent(percent: number): number {
  return Math.min(100, Math.max(0, percent)) / 100;
}

/** "Yes" moved: "no" can never start above it. */
export function withYesAt(node: WorkflowDecisionNode, percent: number): DecisionPatch {
  const yesAt = fromPercent(percent);
  return { yesAt, noBelow: Math.min(node.noBelow, yesAt) };
}

/** "No" moved: it stops where "yes" starts. */
export function withNoBelow(node: WorkflowDecisionNode, percent: number): DecisionPatch {
  return { noBelow: Math.min(fromPercent(percent), node.yesAt) };
}

/** The model a step names: null when the field is empty or repeats the connection's own. */
export function decisionModelOverride(text: string, own: string): string | null {
  const model = text.trim().slice(0, WORKFLOW_DECISION_LIMITS.model);
  return model === '' || model === own ? null : model;
}

/** A time limit in milliseconds kept between two bounds. Null for no number. */
export function clampTimeout(value: number, min: number, max: number): number | null {
  if (!Number.isFinite(value) || value <= 0) return null;
  return Math.round(Math.min(max, Math.max(min, value)));
}
