import type {
  WorkflowConditionNode,
  WorkflowConditionRule,
  WorkflowConditionSource,
} from './workflow';

/** Trimmed, case-insensitive comparison: `True` and ` true ` both match `true`. */
export function evaluateWorkflowCondition(
  node: Pick<WorkflowConditionRule, 'operator' | 'value'>,
  actual: string | undefined,
): boolean {
  const left = (actual ?? '').trim().toLowerCase();
  if (node.operator === 'exists') return left.length > 0;
  const right = node.value.trim().toLowerCase();
  if (node.operator === 'contains') return right.length > 0 && left.includes(right);
  return left === right;
}

/** Reads what a rule compares: the value of a metadata entry, a header or a tag of the key. */
export type WorkflowConditionRead = (
  source: WorkflowConditionSource,
  key: string,
) => string | undefined;

/** The first rule of an If step that holds, or null when the request takes `else`. */
export function matchWorkflowCondition(
  node: Pick<WorkflowConditionNode, 'rules'>,
  read: WorkflowConditionRead,
): WorkflowConditionRule | null {
  return (
    node.rules.find((rule) => evaluateWorkflowCondition(rule, read(rule.source, rule.key))) ?? null
  );
}
