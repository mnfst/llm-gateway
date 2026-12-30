import type { WorkflowConditionRule, WorkflowConditionSource } from '../src/workflow';
import {
  evaluateWorkflowCondition,
  matchWorkflowCondition,
  type WorkflowConditionRead,
} from '../src/workflow-condition';
import { createConditionRule } from '../src/workflow-templates';

const rule = (id: string, over: Partial<WorkflowConditionRule> = {}): WorkflowConditionRule => ({
  ...createConditionRule(id),
  key: 'x-team',
  value: 'a',
  ...over,
});

/** A request that carries these values, keyed `<source>:<key>`. */
const request =
  (values: Record<string, string>): WorkflowConditionRead =>
  (source, key) =>
    Object.hasOwn(values, `${source}:${key}`) ? values[`${source}:${key}`] : undefined;

describe('evaluateWorkflowCondition', () => {
  describe('equals', () => {
    it.each([
      ['true', 'true', true],
      [' True ', 'true', true],
      ['true', '  TRUE ', true],
      ['truest', 'true', false],
      ['tru', 'true', false],
      ['', 'true', false],
      [undefined, 'true', false],
    ] as const)(
      'compares %j with %j whole, trimmed and whatever the case: %s',
      (actual, value, expected) => {
        expect(evaluateWorkflowCondition({ operator: 'equals', value }, actual)).toBe(expected);
      },
    );

    it('holds for a missing or blank value when the rule compares with nothing', () => {
      // The issues keep such a rule from being saved; the comparison itself stays plain.
      expect(evaluateWorkflowCondition({ operator: 'equals', value: '' }, undefined)).toBe(true);
      expect(evaluateWorkflowCondition({ operator: 'equals', value: ' ' }, '  ')).toBe(true);
      expect(evaluateWorkflowCondition({ operator: 'equals', value: '' }, 'x')).toBe(false);
    });
  });

  describe('contains', () => {
    it.each([
      ['Team A', 'team', true],
      ['the team-a key', ' TEAM-A ', true],
      ['team', 'team', true],
      ['tea', 'team', false],
      ['', 'team', false],
      [undefined, 'team', false],
    ] as const)(
      'looks in %j for %j, trimmed and whatever the case: %s',
      (actual, value, expected) => {
        expect(evaluateWorkflowCondition({ operator: 'contains', value }, actual)).toBe(expected);
      },
    );

    it('never holds when the rule looks for nothing: every text contains the empty one', () => {
      expect(evaluateWorkflowCondition({ operator: 'contains', value: '' }, 'anything')).toBe(
        false,
      );
      expect(evaluateWorkflowCondition({ operator: 'contains', value: '  ' }, 'anything')).toBe(
        false,
      );
      expect(evaluateWorkflowCondition({ operator: 'contains', value: '' }, undefined)).toBe(false);
    });
  });

  describe('exists', () => {
    it.each([
      ['x', true],
      [' 0 ', true],
      ['false', true],
      ['', false],
      ['   ', false],
      [undefined, false],
    ] as const)('holds for %j only when something is there: %s', (actual, expected) => {
      expect(evaluateWorkflowCondition({ operator: 'exists', value: '' }, actual)).toBe(expected);
    });

    it('does not read the value of the rule', () => {
      expect(evaluateWorkflowCondition({ operator: 'exists', value: 'other' }, 'x')).toBe(true);
      expect(evaluateWorkflowCondition({ operator: 'exists', value: 'x' }, undefined)).toBe(false);
    });
  });
});

describe('matchWorkflowCondition', () => {
  it('answers the rule that holds', () => {
    const vip = rule('vip', { value: 'vip' });
    const node = { rules: [rule('a'), vip] };
    expect(matchWorkflowCondition(node, request({ 'header:x-team': 'VIP' }))).toBe(vip);
  });

  it('takes the first rule that holds when several do, in the order of the step', () => {
    const exact = rule('exact', { value: 'team-a' });
    const loose = rule('loose', { operator: 'contains', value: 'team' });
    const any = rule('any', { operator: 'exists' });
    const read = request({ 'header:x-team': 'team-a' });
    expect(matchWorkflowCondition({ rules: [exact, loose, any] }, read)).toBe(exact);
    expect(matchWorkflowCondition({ rules: [any, loose, exact] }, read)).toBe(any);
    expect(matchWorkflowCondition({ rules: [loose, exact, any] }, read)).toBe(loose);
  });

  it('answers null when no rule holds: the request takes otherwise', () => {
    const node = { rules: [rule('a'), rule('b', { value: 'b' })] };
    expect(matchWorkflowCondition(node, request({ 'header:x-team': 'c' }))).toBeNull();
    expect(matchWorkflowCondition(node, request({}))).toBeNull();
  });

  it('answers null for an If step without a rule, and reads nothing', () => {
    const read = jest.fn();
    expect(matchWorkflowCondition({ rules: [] }, read)).toBeNull();
    expect(read).not.toHaveBeenCalled();
  });

  it('reads each rule from its own source and key', () => {
    const rules = [
      rule('meta', { source: 'metadata', key: 'private', value: 'true' }),
      rule('tag', { source: 'tag', key: 'team', value: 'a' }),
      rule('header', { source: 'header', key: 'x-team', value: 'a' }),
    ];
    const seen: [WorkflowConditionSource, string][] = [];
    const read: WorkflowConditionRead = (source, key) => {
      seen.push([source, key]);
      return source === 'tag' ? 'a' : undefined;
    };
    expect(matchWorkflowCondition({ rules }, read)?.id).toBe('tag');
    // The rules behind the one that holds are not read.
    expect(seen).toEqual([
      ['metadata', 'private'],
      ['tag', 'team'],
    ]);
  });

  it('does not mix up the sources: a header named like a tag is not the tag', () => {
    const node = { rules: [rule('tag', { source: 'tag', key: 'team', value: 'a' })] };
    expect(matchWorkflowCondition(node, request({ 'header:team': 'a' }))).toBeNull();
    expect(matchWorkflowCondition(node, request({ 'tag:team': 'a' }))?.id).toBe('tag');
  });

  it('lets a rule that only asks for a value hold for any value', () => {
    const node = { rules: [rule('has', { operator: 'exists', value: '' }), rule('a')] };
    expect(matchWorkflowCondition(node, request({ 'header:x-team': 'a' }))?.id).toBe('has');
    expect(matchWorkflowCondition(node, request({ 'header:x-team': ' ' }))).toBeNull();
  });
});
