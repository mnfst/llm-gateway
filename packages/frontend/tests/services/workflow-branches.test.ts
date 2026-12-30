import { describe, expect, it } from 'vitest';
import {
  WORKFLOW_CONDITION_MAX_RULES,
  createConditionNode,
  createConditionRule,
  createDecisionNode,
  type WorkflowConditionNode,
  type WorkflowConditionRule,
} from 'manifest-shared';
import {
  NEW_BRANCH_LABEL,
  OTHERWISE_LABEL,
  addRule,
  canAddRule,
  conditionRuleName,
  conditionRuleSummary,
  moveRule,
  portLabel,
  removeRule,
  sanitizeConditionKey,
  updateRule,
} from '../../src/services/workflow-branches';

const rule = (id: string, over: Partial<WorkflowConditionRule> = {}): WorkflowConditionRule => ({
  ...createConditionRule(id),
  ...over,
});
/** An If step with three branches, each sent to its own step. */
const three = (): WorkflowConditionNode => ({
  ...createConditionNode('gate'),
  rules: [
    rule('b1', { label: 'Pro', key: 'x-plan', value: 'pro' }),
    rule('b2', { key: 'x-plan', value: 'team' }),
    rule('b3', { source: 'tag', key: 'team', operator: 'exists' }),
  ],
  outputs: { b1: 'pro', b2: 'team', b3: null, else: 'model' },
});

describe('the name of a branch', () => {
  it('says in a few words what a branch checks', () => {
    expect(conditionRuleSummary(rule('b1'))).toBe(NEW_BRANCH_LABEL);
    expect(conditionRuleSummary(rule('b1', { key: 'x-plan', value: 'pro' }))).toBe('x-plan = pro');
    expect(conditionRuleSummary(rule('b1', { key: 'x-plan' }))).toBe('x-plan = …');
    expect(
      conditionRuleSummary(rule('b1', { key: 'x-plan', operator: 'contains', value: 'pro' })),
    ).toBe('x-plan contains pro');
    expect(
      conditionRuleSummary(
        rule('b1', { source: 'metadata', key: 'private', operator: 'exists', value: 'old' }),
      ),
    ).toBe('metadata private is set');
    expect(conditionRuleSummary(rule('b1', { source: 'tag', key: 'team', value: 'legal' }))).toBe(
      'tag team = legal',
    );
  });

  it('prefers the name the branch was given', () => {
    expect(conditionRuleName(rule('b1', { label: ' Pro plan ', key: 'x-plan' }))).toBe('Pro plan');
    expect(conditionRuleName(rule('b1', { label: '  ', key: 'x-plan', value: 'pro' }))).toBe(
      'x-plan = pro',
    );
  });

  it('names the branches of an If step, and leaves the others as they are', () => {
    const node = three();
    expect(portLabel(node, 'b1')).toBe('Pro');
    expect(portLabel(node, 'b2')).toBe('x-plan = team');
    expect(portLabel(node, 'else')).toBe(OTHERWISE_LABEL);
    // A branch a run took before it was removed keeps its id.
    expect(portLabel(node, 'b9')).toBe('b9');
    expect(portLabel(createDecisionNode('d'), 'yes')).toBe('yes');
    expect(portLabel(undefined, 'next')).toBe('next');
  });
});

describe('changes to the branches', () => {
  it('adds a branch before "otherwise", with an id no branch has', () => {
    const node = three();
    const patch = addRule(node);
    expect(patch.rules.map((r) => r.id)).toEqual(['b1', 'b2', 'b3', 'b4']);
    expect(patch.rules[3]).toEqual(createConditionRule('b4'));
    expect(Object.keys(patch.outputs)).toEqual(['b1', 'b2', 'b3', 'b4', 'else']);
    expect(patch.outputs).toMatchObject({ b1: 'pro', b4: null, else: 'model' });
    // An id an output still carries is not given again.
    const leftover = { ...node, rules: node.rules.slice(1) };
    expect(addRule(leftover).rules.at(-1)!.id).toBe('b4');
  });

  it('stops at the most branches a step can hold', () => {
    const rules = Array.from({ length: WORKFLOW_CONDITION_MAX_RULES }, (_, i) => rule(`b${i + 1}`));
    const full = { ...three(), rules };
    expect(canAddRule(three())).toBe(true);
    expect(canAddRule(full)).toBe(false);
    expect(addRule(full)).toEqual({ rules: full.rules, outputs: full.outputs });
  });

  it('removes a branch with its output', () => {
    const patch = removeRule(three(), 'b2');
    expect(patch.rules.map((r) => r.id)).toEqual(['b1', 'b3']);
    expect(patch.outputs).toEqual({ b1: 'pro', b3: null, else: 'model' });
  });

  it('moves a branch up or down, its output with it', () => {
    const down = moveRule(three(), 'b1', 1);
    expect(down.rules.map((r) => r.id)).toEqual(['b2', 'b1', 'b3']);
    expect(Object.keys(down.outputs)).toEqual(['b2', 'b1', 'b3', 'else']);
    expect(down.outputs.b1).toBe('pro');
    expect(moveRule(three(), 'b3', -1).rules.map((r) => r.id)).toEqual(['b1', 'b3', 'b2']);
  });

  it('leaves the step alone when a branch cannot move', () => {
    const node = three();
    const same = { rules: node.rules, outputs: node.outputs };
    expect(moveRule(node, 'b1', -1)).toEqual(same);
    expect(moveRule(node, 'b3', 1)).toEqual(same);
    expect(moveRule(node, 'gone', 1)).toEqual(same);
  });

  it('gives "otherwise" an output when the step had none', () => {
    const node = { ...three(), outputs: { b1: 'pro' } };
    expect(removeRule(node, 'b3').outputs).toEqual({ b1: 'pro', b2: null, else: null });
  });

  it('changes what one branch is called or checks', () => {
    const patch = updateRule(three(), 'b2', { label: 'Team', value: 'teams' });
    expect(patch.rules[1]).toMatchObject({
      id: 'b2',
      label: 'Team',
      key: 'x-plan',
      value: 'teams',
    });
    expect(patch.rules[0]).toEqual(three().rules[0]);
    expect(patch).not.toHaveProperty('outputs');
  });
});

describe('sanitizeConditionKey', () => {
  it('keeps what the name of a header, a metadata key or a tag may hold', () => {
    expect(sanitizeConditionKey('X-Plan_Name!', 'header')).toBe('x-planname');
    expect(sanitizeConditionKey('a'.repeat(80), 'header')).toHaveLength(64);
    expect(sanitizeConditionKey('Private Key_1', 'metadata')).toBe('privatekey_1');
    expect(sanitizeConditionKey('b'.repeat(40), 'metadata')).toHaveLength(32);
    expect(sanitizeConditionKey('_-Team name', 'tag')).toBe('teamname');
    expect(sanitizeConditionKey('c'.repeat(60), 'tag')).toHaveLength(40);
  });
});
