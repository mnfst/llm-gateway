import type {
  WorkflowConditionRule,
  WorkflowConditionSource,
  WorkflowDefinition,
} from 'manifest-shared';

/** What a test request can carry so that each branch of the If steps can be tried. */

/** A metadata value an If step looks for. */
export interface TestMark {
  key: string;
  value: string;
}

/** A header an If step reads, with a value that makes its condition true. */
export interface TestHeader {
  name: string;
  example: string;
}

/** The branches of the If steps that read `source`, once they say what they read. */
function conditions(
  definition: WorkflowDefinition,
  source: WorkflowConditionSource,
): WorkflowConditionRule[] {
  return definition.nodes.flatMap((node) =>
    node.type === 'condition'
      ? node.rules.filter((rule) => rule.source === source && rule.key !== '')
      : [],
  );
}

/** The value that makes a branch match; a branch that only asks for a value gets "true". */
function passingValue(rule: WorkflowConditionRule): string {
  return rule.operator === 'exists' ? 'true' : rule.value;
}

/** Metadata the workflow's If steps look for, offered as switches on a test request. */
export function testableMarks(definition: WorkflowDefinition): TestMark[] {
  const marks = new Map<string, TestMark>();
  for (const node of conditions(definition, 'metadata')) {
    const value = passingValue(node);
    if (value !== '') marks.set(`${node.key}=${value}`, { key: node.key, value });
  }
  return [...marks.values()];
}

/** The headers the workflow's If steps read, each one once: a test gives them a value. */
export function testableHeaders(definition: WorkflowDefinition): TestHeader[] {
  const headers = new Map<string, TestHeader>();
  for (const node of conditions(definition, 'header')) {
    if (!headers.has(node.key))
      headers.set(node.key, { name: node.key, example: passingValue(node) });
  }
  return [...headers.values()];
}

/** True when an If step reads a tag of the key: a test uses the tags the key really has. */
export function hasTagConditions(definition: WorkflowDefinition): boolean {
  return conditions(definition, 'tag').length > 0;
}
