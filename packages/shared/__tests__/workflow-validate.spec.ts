import { WORKFLOW_MAX_NODES } from '../src/workflow';
import { createWorkflowFromTemplate, WORKFLOW_TEMPLATE_IDS } from '../src/workflow-template-list';
import { createMaskingWorkflow } from '../src/workflow-templates';
import { parseWorkflowDefinition } from '../src/workflow-validate';

type Raw = Record<string, unknown>;

const start = (next: unknown = 'n') => ({ id: 'request', type: 'start', outputs: { next } });
const wrap = (nodes: unknown[], over: Raw = {}) => ({
  version: 1,
  start: 'request',
  nodes,
  ...over,
});
const errorOf = (value: unknown): string => {
  const result = parseWorkflowDefinition(value);
  if (result.ok) throw new Error('expected a parse error');
  return result.error;
};
/** Parses a workflow made of the request step and one more. */
const parseNode = (node: Raw) => {
  const result = parseWorkflowDefinition(wrap([start(), { id: 'n', ...node }]));
  if (!result.ok) throw new Error(result.error);
  return result.definition.nodes[1];
};
const nodeError = (node: Raw) => errorOf(wrap([start(), { id: 'n', ...node }]));

const route = { provider: 'openai', authType: 'api_key', model: 'm' };
const condition = {
  type: 'condition',
  source: 'metadata',
  operator: 'equals',
  key: 'k',
  value: 'v',
};
const guard = { type: 'guard', action: 'mask' };

describe('parseWorkflowDefinition', () => {
  it.each(WORKFLOW_TEMPLATE_IDS)('returns the template %s unchanged', (id) => {
    const definition = createWorkflowFromTemplate(id);
    const stored: unknown = JSON.parse(JSON.stringify(definition));
    expect(parseWorkflowDefinition(stored)).toEqual({ ok: true, definition });
  });

  describe('graph', () => {
    it.each([
      [null, 'Workflow must be an object'],
      [[], 'Workflow must be an object'],
      [wrap([start()], { version: 2 }), 'Unsupported workflow version'],
      [wrap([]), 'A workflow needs steps'],
      [{ version: 1, start: 'request' }, 'A workflow needs steps'],
      [wrap(['x']), 'Each step must be an object'],
      [wrap([{ type: 'start' }]), 'Each step needs a valid id'],
      [wrap([{ id: 'a b', type: 'start' }]), 'Each step needs a valid id'],
      [wrap([start(null), start(null)]), 'Two steps share the id "request"'],
      [wrap([start(null)], { start: 'other' }), 'A workflow must begin with the request step'],
      [wrap([start(null)], { start: 3 }), 'A workflow must begin with the request step'],
      [wrap([{ id: 'request', type: 'restore' }]), 'A workflow must begin with the request step'],
      [wrap([start('gone')]), 'request: branch "next" points to a missing step'],
    ])('refuses %j', (value, error) => {
      expect(errorOf(value)).toBe(error);
    });

    it('refuses an unknown step type', () => {
      expect(nodeError({ type: 'magic' })).toContain('Step "n" type must be one of: start');
    });

    it('refuses a saved AI check step, a type that no longer exists', () => {
      const saved = { type: 'classifier', route, questions: ['Is it?'], onError: 'no' };
      expect(nodeError(saved)).toBe(
        'Step "n" type must be one of: start, condition, guard, decision, inference, restore, block',
      );
    });

    it('refuses more steps than the limit', () => {
      const nodes = Array.from({ length: WORKFLOW_MAX_NODES + 1 }, (_, i) => ({
        id: `r${i}`,
        type: 'restore',
      }));
      expect(errorOf(wrap(nodes))).toContain(`at most ${WORKFLOW_MAX_NODES} steps`);
    });

    it('refuses loops and branches back to the request', () => {
      const back = (next: string) => ({ ...guard, id: 'n', outputs: { next } });
      expect(errorOf(wrap([start(), back('n')]))).toBe('A workflow cannot loop back on itself');
      expect(errorOf(wrap([start(), back('request')]))).toContain('back to the request step');
    });

    it('accepts two branches that join', () => {
      const nodes = [
        start(),
        { ...condition, id: 'n', outputs: { true: 'm', false: 'm' } },
        { id: 'm', type: 'inference' },
      ];
      expect(parseWorkflowDefinition(wrap(nodes)).ok).toBe(true);
    });

    it('drops steps nothing leads to and outputs that are not ports', () => {
      const result = parseWorkflowDefinition(
        wrap([
          { ...start(null), outputs: { next: '', extra: 'x' } },
          { id: 'orphan', type: 'restore' },
        ]),
      );
      expect(result).toEqual({
        ok: true,
        definition: wrap([{ id: 'request', type: 'start', label: '', outputs: { next: null } }]),
      });
    });
  });

  describe('labels', () => {
    it('trims a label and refuses a long one', () => {
      expect(parseNode({ type: 'restore', label: '  Put back ' }).label).toBe('Put back');
      expect(nodeError({ type: 'restore', label: 'x'.repeat(61) })).toContain('longer than 60');
      expect(nodeError({ type: 'restore', label: 3 })).toBe('Step "n" name must be text');
    });
  });

  describe('condition', () => {
    it('lower-cases the key and keeps an empty one', () => {
      expect(parseNode({ ...condition, key: ' My_Key ' })).toMatchObject({ key: 'my_key' });
      expect(parseNode({ ...condition, key: undefined })).toMatchObject({ key: '' });
    });

    it('checks the key against its source', () => {
      expect(nodeError({ ...condition, source: 'header', key: 'x_team' })).toContain('header name');
      expect(parseNode({ ...condition, source: 'header', key: 'X-Team' })).toMatchObject({
        key: 'x-team',
      });
      expect(nodeError({ ...condition, key: 'a.b' })).toContain('not a valid metadata name');
      expect(nodeError({ ...condition, operator: 'like' })).toContain('operator must be one of');
    });

    // Good test: a tag is set on the key, so a condition on it cannot be steered by the caller.
    it('reads a tag of the key, under the rules of a tag name', () => {
      expect(parseNode({ ...condition, source: 'tag', key: ' Team_a-1 ' })).toMatchObject({
        source: 'tag',
        key: 'team_a-1',
      });
      expect(parseNode({ ...condition, source: 'tag', key: '' })).toMatchObject({ key: '' });
      expect(nodeError({ ...condition, source: 'tag', key: 'team.a' })).toBe(
        'Step "n": "team.a" is not a valid tag name',
      );
      expect(nodeError({ ...condition, source: 'tag', key: '-team' })).toContain('valid tag name');
      expect(nodeError({ ...condition, source: 'tag', key: 'constructor' })).toBe(
        'Step "n": "constructor" is not a valid tag name',
      );
      expect(nodeError({ ...condition, source: 'cookie' })).toBe(
        'Step "n" source must be one of: metadata, header, tag',
      );
    });
  });

  describe('inference and block', () => {
    it('works out the source of a workflow saved without one', () => {
      expect(parseNode({ type: 'inference' })).toMatchObject({ source: 'routing', metadata: {} });
      expect(parseNode({ type: 'inference', route })).toMatchObject({ source: 'model' });
      expect(nodeError({ type: 'inference', source: 'magic' })).toContain('model must be one of');
    });

    it('keeps only the fields of a route', () => {
      const inference = { type: 'inference' };
      expect(parseNode({ ...inference, route: { ...route, extra: 1 } })).toMatchObject({
        route: { ...route, keyLabel: null },
      });
      expect(parseNode({ ...inference, route: { ...route, keyLabel: 'a' } })).toMatchObject({
        route: { ...route, keyLabel: 'a' },
      });
      expect(nodeError({ ...inference, route: { model: 'm' } })).toContain('invalid model');
    });

    it('cleans metadata and refuses what a header cannot carry', () => {
      const inference = (metadata: unknown) => ({ type: 'inference', metadata });
      expect(parseNode(inference({ ' Private ': ' true ' }))).toMatchObject({
        metadata: { private: 'true' },
      });
      expect(nodeError(inference({ 'a b': 'x' }))).toContain('metadata key "a b"');
      expect(nodeError(inference({ a: 'é' }))).toContain('metadata value for "a"');
      expect(nodeError(inference({ a: 1 }))).toContain('metadata value for "a"');
      const many = Object.fromEntries(Array.from({ length: 9 }, (_, i) => [`k${i}`, 'v']));
      expect(nodeError(inference(many))).toContain('more than 8 metadata entries');
    });

    it('reads the message of a Block step, which has no output', () => {
      expect(parseNode({ type: 'block', message: ' No. ', outputs: { next: 'n' } })).toEqual({
        id: 'n',
        type: 'block',
        label: '',
        message: 'No.',
        outputs: {},
      });
    });
  });

  it('lets an unexpected failure through', () => {
    const broken = createMaskingWorkflow();
    Object.defineProperty(broken, 'nodes', {
      get() {
        throw new RangeError('boom');
      },
    });
    expect(() => parseWorkflowDefinition(broken)).toThrow(RangeError);
  });
});
