import { WORKFLOW_CONDITION_MAX_RULES, type WorkflowConditionNode } from '../src/workflow';
import { workflowIssues } from '../src/workflow-issues';
import { parseWorkflowDefinition } from '../src/workflow-validate';

type Raw = Record<string, unknown>;

const start = { id: 'request', type: 'start', outputs: { next: 'n' } };
const model = { id: 'm', type: 'inference' };
const wrap = (node: Raw) => ({ version: 1, start: 'request', nodes: [start, node, model] });
const rule = (id: unknown = 'b1', over: Raw = {}): Raw => ({
  id,
  source: 'metadata',
  operator: 'equals',
  key: 'k',
  value: 'v',
  ...over,
});
/** Parses a workflow made of the request step, one If step and a model. */
const parseIf = (over: Raw): WorkflowConditionNode => {
  const result = parseWorkflowDefinition(wrap({ id: 'n', type: 'condition', ...over }));
  if (!result.ok) throw new Error(result.error);
  return result.definition.nodes[1] as WorkflowConditionNode;
};
const ifError = (over: Raw): string => {
  const result = parseWorkflowDefinition(wrap({ id: 'n', type: 'condition', ...over }));
  if (result.ok) throw new Error('expected a parse error');
  return result.error;
};
const parseRule = (over: Raw) => parseIf({ rules: [rule('b1', over)] }).rules[0];
const ruleError = (over: Raw) => ifError({ rules: [rule('b1', over)] });

describe('parseWorkflowDefinition: If step', () => {
  it('keeps the rules in their order, with one branch each and then otherwise', () => {
    const rules = [
      rule('vip', { label: ' VIP ' }),
      rule('b2', { source: 'header', key: 'X-Team' }),
    ];
    const outputs = { else: 'm', b2: 'm', vip: 'm' };
    expect(parseIf({ label: 'Route', rules, outputs })).toEqual({
      id: 'n',
      type: 'condition',
      label: 'Route',
      rules: [
        { id: 'vip', label: 'VIP', source: 'metadata', key: 'k', operator: 'equals', value: 'v' },
        { id: 'b2', label: '', source: 'header', key: 'x-team', operator: 'equals', value: 'v' },
      ],
      outputs: { vip: 'm', b2: 'm', else: 'm' },
    });
    expect(Object.keys(parseIf({ rules, outputs }).outputs)).toEqual(['vip', 'b2', 'else']);
  });

  it('reads a step saved without rules as one that only has otherwise', () => {
    for (const rules of [undefined, null, 'b1', { b1: rule() }]) {
      expect(parseIf({ rules, outputs: { b1: 'm', else: 'm' } })).toMatchObject({
        rules: [],
        outputs: { else: 'm' },
      });
    }
    // The fields of the first shape of the step (one test, two branches) are not rules.
    const older = { source: 'metadata', key: 'k', operator: 'equals', value: 'v' };
    const node = parseIf({ ...older, outputs: { true: 'm', false: 'm' } });
    expect(node).toEqual({
      id: 'n',
      type: 'condition',
      label: '',
      rules: [],
      outputs: { else: null },
    });
  });

  describe('the id of a branch', () => {
    it.each([[undefined], [3], [''], ['B1'], ['a b'], ['a.b'], ['x'.repeat(25)]])(
      'refuses %j',
      (id) => {
        expect(ifError({ rules: [{ ...rule(), id }] })).toBe(
          'Step "n": each branch needs a valid id',
        );
      },
    );

    it('accepts lower-case letters, digits, "-" and "_", up to 24 characters', () => {
      const ids = ['b1', 'a-b_c', '0', 'x'.repeat(24)];
      expect(parseIf({ rules: ids.map((id) => rule(id)) }).rules.map((r) => r.id)).toEqual(ids);
    });

    it('refuses "else", the name of the otherwise branch', () => {
      expect(ifError({ rules: [rule('else')] })).toBe('Step "n": each branch needs a valid id');
    });

    it('refuses two branches with the same id', () => {
      expect(ifError({ label: 'Route', rules: [rule('b1'), rule('b2'), rule('b1')] })).toBe(
        'Route: two branches share the id "b1"',
      );
    });

    it('refuses a branch that is not an object', () => {
      expect(ifError({ rules: ['b1'] })).toBe('Each branch of Step "n" must be an object');
      expect(ifError({ rules: [null] })).toBe('Each branch of Step "n" must be an object');
      expect(ifError({ rules: [[rule()]] })).toBe('Each branch of Step "n" must be an object');
    });
  });

  it(`accepts ${WORKFLOW_CONDITION_MAX_RULES} branches and refuses one more`, () => {
    const many = (count: number) => Array.from({ length: count }, (_, i) => rule(`b${i + 1}`));
    const full = parseIf({ rules: many(WORKFLOW_CONDITION_MAX_RULES) });
    expect(full.rules).toHaveLength(WORKFLOW_CONDITION_MAX_RULES);
    expect(Object.keys(full.outputs)).toHaveLength(WORKFLOW_CONDITION_MAX_RULES + 1);
    expect(ifError({ rules: many(WORKFLOW_CONDITION_MAX_RULES + 1) })).toBe(
      `Step "n" has more than ${WORKFLOW_CONDITION_MAX_RULES} branches`,
    );
  });

  describe('branches', () => {
    it('keeps a target only for a rule the step has, and for otherwise', () => {
      const outputs = { b1: 'm', gone: 'm', true: 'm', false: 'm', next: 'm', else: 'm' };
      expect(parseIf({ rules: [rule()], outputs }).outputs).toEqual({ b1: 'm', else: 'm' });
    });

    it('leaves a branch open when its target is missing, empty or not text', () => {
      const rules = [rule('a'), rule('b'), rule('c')];
      const outputs = { a: '', b: 3, else: null };
      expect(parseIf({ rules, outputs }).outputs).toEqual({
        a: null,
        b: null,
        c: null,
        else: null,
      });
      for (const none of [undefined, null, 'm', 3]) {
        expect(parseIf({ rules: [rule()], outputs: none }).outputs).toEqual({
          b1: null,
          else: null,
        });
      }
    });

    // Good test: a branch named like a method of every object must not find that method as its target.
    it('does not read a branch named "constructor" from the prototype', () => {
      const open = parseIf({ rules: [rule('constructor')], outputs: { else: 'm' } });
      expect(Object.keys(open.outputs)).toEqual(['constructor', 'else']);
      expect(open.outputs.constructor).toBeNull();
      const [issue] = workflowIssues({ version: 1, start: 'request', nodes: [open] });
      expect(issue).toMatchObject({ port: 'constructor', code: 'dangling_output' });
      const set = parseIf({ rules: [rule('constructor')], outputs: { constructor: 'm' } });
      expect(set.outputs).toEqual({ constructor: 'm', else: null });
    });

    // Good test: `outputs.__proto__ = x` sets no key, so the branch would lead nowhere and no issue would say so.
    it('refuses a branch named "__proto__", which an object cannot keep as a key', () => {
      const stored: unknown = JSON.parse(
        '{"rules":[{"id":"__proto__","source":"header","key":"x","operator":"equals","value":"1"}],' +
          '"outputs":{"__proto__":"m","else":"m"}}',
      );
      expect(ifError(stored as Raw)).toBe('Step "n": each branch needs a valid id');
    });
  });

  describe('what a branch checks', () => {
    it('lower-cases the key and keeps an empty one', () => {
      expect(parseRule({ key: ' My_Key ' })).toMatchObject({ key: 'my_key' });
      expect(parseRule({ key: undefined })).toMatchObject({ key: '' });
      expect(parseRule({ key: '   ' })).toMatchObject({ key: '' });
    });

    it('checks the key against its source', () => {
      expect(ruleError({ source: 'header', key: 'x_team' })).toBe(
        'Step "n": "x_team" is not a valid header name',
      );
      expect(parseRule({ source: 'header', key: 'X-Team' })).toMatchObject({ key: 'x-team' });
      expect(ruleError({ key: 'a.b' })).toBe('Step "n": "a.b" is not a valid metadata name');
      expect(ruleError({ key: 3 })).toBe('Step "n" key must be text');
      expect(ruleError({ key: 'k'.repeat(65) })).toBe('Step "n" key is longer than 64 characters');
    });

    // Good test: a tag is set on the key, so a branch on it cannot be steered by the caller.
    it('reads a tag of the key, under the rules of a tag name', () => {
      expect(parseRule({ source: 'tag', key: ' Team_a-1 ' })).toMatchObject({
        source: 'tag',
        key: 'team_a-1',
      });
      expect(parseRule({ source: 'tag', key: '' })).toMatchObject({ key: '' });
      expect(ruleError({ source: 'tag', key: 'team.a' })).toBe(
        'Step "n": "team.a" is not a valid tag name',
      );
      expect(ruleError({ source: 'tag', key: '-team' })).toContain('valid tag name');
      expect(ruleError({ source: 'tag', key: 'constructor' })).toBe(
        'Step "n": "constructor" is not a valid tag name',
      );
    });

    it('refuses an unknown source or operator, naming the step', () => {
      expect(ruleError({ source: 'cookie' })).toBe(
        'Step "n" source must be one of: metadata, header, tag',
      );
      expect(ruleError({ source: undefined })).toContain('source must be one of');
      expect(ruleError({ operator: 'like' })).toBe(
        'Step "n" operator must be one of: equals, contains, exists',
      );
      expect(ifError({ label: 'Route', rules: [rule('b1', { operator: undefined })] })).toBe(
        'Route operator must be one of: equals, contains, exists',
      );
    });

    it('trims the name and the value of a branch, and refuses long ones', () => {
      expect(parseRule({ label: '  Team A ', value: ' a ' })).toMatchObject({
        label: 'Team A',
        value: 'a',
      });
      expect(parseRule({ label: undefined, value: undefined })).toMatchObject({
        label: '',
        value: '',
      });
      expect(ruleError({ label: 'x'.repeat(61) })).toBe(
        'Step "n" branch name is longer than 60 characters',
      );
      expect(ruleError({ label: 3 })).toBe('Step "n" branch name must be text');
      expect(ruleError({ value: 'x'.repeat(129) })).toBe(
        'Step "n" value is longer than 128 characters',
      );
      expect(ruleError({ value: true })).toBe('Step "n" value must be text');
    });

    it('keeps only the fields of a rule', () => {
      expect(
        parseRule({ extra: 1, outputs: { next: 'm' }, operator: 'exists', value: '' }),
      ).toEqual({
        id: 'b1',
        label: '',
        source: 'metadata',
        key: 'k',
        operator: 'exists',
        value: '',
      });
    });
  });
});
