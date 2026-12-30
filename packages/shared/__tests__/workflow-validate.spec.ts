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
  rules: [{ id: 'b1', source: 'metadata', operator: 'equals', key: 'k', value: 'v' }],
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
        { ...condition, id: 'n', outputs: { b1: 'm', else: 'm' } },
        { id: 'm', type: 'inference' },
      ];
      const result = parseWorkflowDefinition(wrap(nodes));
      expect(result.ok && result.definition.nodes.map((node) => node.id)).toEqual([
        'request',
        'n',
        'm',
      ]);
    });

    it('refuses a loop that goes through a branch of an If step', () => {
      const nodes = [
        start(),
        { ...condition, id: 'n', outputs: { b1: 'g', else: 'm' } },
        { ...guard, id: 'g', outputs: { next: 'n' } },
        { id: 'm', type: 'inference' },
      ];
      expect(errorOf(wrap(nodes))).toBe('A workflow cannot loop back on itself');
      const missing = [start(), { ...condition, id: 'n', label: 'Split', outputs: { b1: 'gone' } }];
      expect(errorOf(wrap(missing))).toBe('Split: branch "b1" points to a missing step');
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

  describe('inference and block', () => {
    it('sends a model step saved without a source to the default route of the key', () => {
      expect(parseNode({ type: 'inference' })).toEqual({
        id: 'n',
        type: 'inference',
        label: '',
        source: 'routing',
        tier: null,
        metadata: {},
        outputs: { next: null },
      });
      // No source: a tier named beside it is not enough to leave the default route.
      expect(parseNode({ type: 'inference', tier: 't1' })).toMatchObject({
        source: 'routing',
        tier: null,
      });
    });

    it('refuses a route that is neither the default one nor a custom tier', () => {
      expect(nodeError({ type: 'inference', source: 'magic' })).toBe(
        'Step "n" route must be one of: routing, tier',
      );
      // The inline model of an older draft: a route is stored with the routing of the key.
      expect(nodeError({ type: 'inference', source: 'model', route })).toBe(
        'Step "n" route must be one of: routing, tier',
      );
      expect(nodeError({ type: 'inference', source: null })).toContain('route must be one of');
    });

    it('keeps the tier of a step that uses one, trimmed, and null until one is chosen', () => {
      const tier = (value?: unknown) =>
        parseNode({ type: 'inference', source: 'tier', tier: value });
      expect(tier(' t1 ')).toMatchObject({ source: 'tier', tier: 't1' });
      expect(tier()).toMatchObject({ source: 'tier', tier: null });
      expect(tier(null)).toMatchObject({ source: 'tier', tier: null });
      expect(tier('   ')).toMatchObject({ source: 'tier', tier: null });
      expect(nodeError({ type: 'inference', source: 'tier', tier: 3 })).toBe(
        'Step "n" route must be text',
      );
      expect(
        nodeError({ type: 'inference', label: 'Fast', source: 'tier', tier: 'x'.repeat(129) }),
      ).toBe('Fast route is longer than 128 characters');
    });

    it('drops the tier of a step on the default route, without reading it', () => {
      const routing = { type: 'inference', source: 'routing' };
      expect(parseNode({ ...routing, tier: 't1' })).toMatchObject({
        source: 'routing',
        tier: null,
      });
      expect(parseNode({ ...routing, tier: 3 })).toMatchObject({ source: 'routing', tier: null });
    });

    it('keeps nothing of an inline model: only the fields of a model step', () => {
      const saved = { type: 'inference', route, responseMode: 'stream', outputs: { next: null } };
      expect(Object.keys(parseNode(saved)).sort()).toEqual(
        ['id', 'label', 'metadata', 'outputs', 'source', 'tier', 'type'].sort(),
      );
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
