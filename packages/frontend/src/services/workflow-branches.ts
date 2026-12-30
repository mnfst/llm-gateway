import {
  WORKFLOW_CONDITION_ELSE,
  WORKFLOW_CONDITION_MAX_RULES,
  createConditionRule,
  type WorkflowConditionNode,
  type WorkflowConditionRule,
  type WorkflowConditionSource,
  type WorkflowNode,
} from 'manifest-shared';

/**
 * The branches of an If step: how each one is called on the canvas, and the
 * changes the step's settings make to them. A change answers the patch of the
 * step, with its outputs in the order of its branches so that the same
 * branches always read as the same step.
 */

/** The branch a request takes when no other branch matches. */
export const OTHERWISE_LABEL = 'Otherwise';
/** A branch that does not say yet what it checks. */
export const NEW_BRANCH_LABEL = 'New branch';

const OPERATOR_WORDS: Record<WorkflowConditionRule['operator'], string> = {
  equals: '=',
  contains: 'contains',
  exists: 'is set',
};

/** What a branch checks, in a few words: "x-plan = pro", "tag team is set". */
export function conditionRuleSummary(rule: WorkflowConditionRule): string {
  if (rule.key === '') return NEW_BRANCH_LABEL;
  const left = rule.source === 'header' ? rule.key : `${rule.source} ${rule.key}`;
  if (rule.operator === 'exists') return `${left} ${OPERATOR_WORDS.exists}`;
  return `${left} ${OPERATOR_WORDS[rule.operator]} ${rule.value || '…'}`;
}

/** The name of a branch on the canvas: the one it was given, else what it checks. */
export function conditionRuleName(rule: WorkflowConditionRule): string {
  return rule.label.trim() || conditionRuleSummary(rule);
}

/**
 * The name of a branch of a step, as the canvas and a run show it. A branch of
 * an If step that no longer exists (a run kept from an earlier version) keeps its id.
 */
export function portLabel(node: WorkflowNode | undefined, port: string): string {
  if (node?.type !== 'condition') return port;
  if (port === WORKFLOW_CONDITION_ELSE) return OTHERWISE_LABEL;
  const rule = node.rules.find((candidate) => candidate.id === port);
  return rule ? conditionRuleName(rule) : port;
}

export type ConditionPatch = Pick<WorkflowConditionNode, 'rules' | 'outputs'>;

/** The outputs of an If step in the order of its branches, "otherwise" last. */
function orderedOutputs(
  node: WorkflowConditionNode,
  rules: WorkflowConditionRule[],
): Record<string, string | null> {
  const outputs: Record<string, string | null> = {};
  for (const rule of rules) outputs[rule.id] = node.outputs[rule.id] ?? null;
  outputs[WORKFLOW_CONDITION_ELSE] = node.outputs[WORKFLOW_CONDITION_ELSE] ?? null;
  return outputs;
}

export function canAddRule(node: WorkflowConditionNode): boolean {
  return node.rules.length < WORKFLOW_CONDITION_MAX_RULES;
}

function freeRuleId(node: WorkflowConditionNode): string {
  const taken = new Set([...Object.keys(node.outputs), ...node.rules.map((rule) => rule.id)]);
  let n = 1;
  while (taken.has(`b${n}`)) n += 1;
  return `b${n}`;
}

/** One more branch, before "otherwise". It reads a header until told otherwise. */
export function addRule(node: WorkflowConditionNode): ConditionPatch {
  if (!canAddRule(node)) return { rules: node.rules, outputs: node.outputs };
  const rules = [...node.rules, createConditionRule(freeRuleId(node))];
  return { rules, outputs: orderedOutputs(node, rules) };
}

/** Takes a branch out. What only it led to is dropped by the editor. */
export function removeRule(node: WorkflowConditionNode, ruleId: string): ConditionPatch {
  const rules = node.rules.filter((rule) => rule.id !== ruleId);
  return { rules, outputs: orderedOutputs(node, rules) };
}

/** Moves a branch one place up (-1) or down (1): the first branch that matches wins. */
export function moveRule(
  node: WorkflowConditionNode,
  ruleId: string,
  delta: -1 | 1,
): ConditionPatch {
  const from = node.rules.findIndex((rule) => rule.id === ruleId);
  const to = from + delta;
  if (from < 0 || to < 0 || to >= node.rules.length) {
    return { rules: node.rules, outputs: node.outputs };
  }
  const rules = [...node.rules];
  const [moved] = rules.splice(from, 1);
  rules.splice(to, 0, moved!);
  return { rules, outputs: orderedOutputs(node, rules) };
}

/** Changes what a branch is called or what it checks. Its output is left alone. */
export function updateRule(
  node: WorkflowConditionNode,
  ruleId: string,
  patch: Partial<Omit<WorkflowConditionRule, 'id'>>,
): Pick<WorkflowConditionNode, 'rules'> {
  return {
    rules: node.rules.map((rule) => (rule.id === ruleId ? { ...rule, ...patch } : rule)),
  };
}

/** Keeps only the characters a metadata key, a header name or a tag name may contain. */
export function sanitizeConditionKey(raw: string, source: WorkflowConditionSource): string {
  const lower = raw.toLowerCase();
  if (source === 'header') return lower.replace(/[^a-z0-9-]/g, '').slice(0, 64);
  const kept = lower.replace(/[^a-z0-9_-]/g, '');
  // A tag name starts with a letter or a digit.
  return source === 'tag' ? kept.replace(/^[_-]+/, '').slice(0, 40) : kept.slice(0, 32);
}
