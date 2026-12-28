import { DECISION_PROVIDER_IDS, GUARDRAIL_CHECK_PROVIDER_IDS } from '../src/guardrails';
import { WORKFLOW_MAX_NODES } from '../src/workflow';
import { createWorkflowFromTemplate, WORKFLOW_TEMPLATE_IDS } from '../src/workflow-template-list';
import { createMaskingWorkflow } from '../src/workflow-templates';
import { WORKFLOW_LIMITS, parseWorkflowDefinition } from '../src/workflow-validate';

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
const classifier = { type: 'classifier', onError: 'no' };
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
  });

  describe('classifier', () => {
    it('fills in the defaults', () => {
      expect(parseNode(classifier)).toMatchObject({
        route: null,
        questions: [],
        instruction: '',
        threshold: WORKFLOW_LIMITS.thresholdDefault,
        timeoutMs: WORKFLOW_LIMITS.timeoutDefault,
      });
    });

    it('reads the former single question', () => {
      expect(parseNode({ ...classifier, question: ' Is it? ' })).toMatchObject({
        questions: ['Is it?'],
      });
    });

    it('keeps numbers within their limits and drops empty questions', () => {
      const node = { ...classifier, questions: ['a', ' '], threshold: 4, timeoutMs: 1 };
      expect(parseNode(node)).toMatchObject({ questions: ['a'], threshold: 1, timeoutMs: 200 });
      expect(parseNode({ ...classifier, threshold: NaN })).toMatchObject({ threshold: 0.13 });
      expect(nodeError({ ...classifier, questions: Array(6).fill('q') })).toContain('at most 5');
    });

    it('keeps only the fields of a route', () => {
      expect(parseNode({ ...classifier, route: { ...route, extra: 1 } })).toMatchObject({
        route: { ...route, keyLabel: null },
      });
      expect(parseNode({ ...classifier, route: { ...route, keyLabel: 'a' } })).toMatchObject({
        route: { ...route, keyLabel: 'a' },
      });
      expect(nodeError({ ...classifier, route: { model: 'm' } })).toContain('invalid model');
    });
  });

  describe('guard', () => {
    it('fills in the defaults and removes duplicates', () => {
      expect(parseNode(guard)).toMatchObject({
        guardrail: null,
        detectors: [],
        terms: [],
        ai: null,
        message: '',
      });
      expect(parseNode({ ...guard, guardrail: null })).toMatchObject({ guardrail: null });
      const node = { ...guard, detectors: ['email', 'email'], terms: ['Jane', ' Jane ', ''] };
      expect(parseNode(node)).toMatchObject({ detectors: ['email'], terms: ['Jane'] });
    });

    it('reads its detection model', () => {
      const ai = { route, kinds: ['person', 'person'], timeoutMs: 99_999, onError: 'continue' };
      expect(parseNode({ ...guard, ai })).toMatchObject({
        ai: { kinds: ['person'], timeoutMs: 30_000, onError: 'continue' },
      });
      expect(parseNode({ ...guard, ai: { onError: 'block' } })).toMatchObject({
        ai: { route: null, kinds: [], timeoutMs: 8_000 },
      });
    });

    it('reads its connected guardrail and keeps only its fields', () => {
      const guardrail = { id: ' conn-1 ', provider: 'presidio', onError: 'continue' };
      expect(parseNode({ ...guard, guardrail: { ...guardrail, name: 'x', api_key: 'k' } })).toEqual(
        expect.objectContaining({
          guardrail: { id: 'conn-1', provider: 'presidio', timeoutMs: 8_000, onError: 'continue' },
        }),
      );
    });

    it.each(GUARDRAIL_CHECK_PROVIDER_IDS)('accepts the guardrail provider %s', (provider) => {
      const guardrail = { id: 'conn-1', provider, onError: 'block' };
      expect(parseNode({ ...guard, guardrail })).toMatchObject({ guardrail: { provider } });
    });

    it.each(DECISION_PROVIDER_IDS)('refuses the decision model %s as a guardrail', (provider) => {
      const guardrail = { id: 'conn-1', provider, onError: 'block' };
      expect(() => parseNode({ ...guard, guardrail })).toThrow(/guardrail provider/);
    });

    it.each([
      [1, 500],
      [1234.6, 1235],
      [99_999, 30_000],
      ['2000', 8_000],
      [Infinity, 8_000],
    ])('keeps the timeout %p of a guardrail within its limits', (timeoutMs, expected) => {
      const guardrail = { id: 'conn-1', provider: 'llama_guard', timeoutMs, onError: 'block' };
      expect(parseNode({ ...guard, guardrail })).toMatchObject({
        guardrail: { timeoutMs: expected },
      });
    });

    it.each([
      ['conn-1', 'Step "n" guardrail must be an object'],
      [{ provider: 'presidio', onError: 'block' }, 'Step "n" guardrail is missing'],
      [{ id: '  ', provider: 'presidio', onError: 'block' }, 'Step "n" guardrail is missing'],
      [{ id: 3, provider: 'presidio', onError: 'block' }, 'Step "n" guardrail must be text'],
      [
        { id: 'x'.repeat(129), provider: 'presidio', onError: 'block' },
        'Step "n" guardrail is longer than 128 characters',
      ],
      [
        { id: 'conn-1', provider: 'magic', onError: 'block' },
        `Step "n" guardrail provider must be one of: ${GUARDRAIL_CHECK_PROVIDER_IDS.join(', ')}`,
      ],
      [{ id: 'conn-1', onError: 'block' }, 'Step "n" guardrail provider must be one of'],
      [{ id: 'conn-1', provider: 'presidio' }, 'Step "n" failure mode must be one of: block'],
      [{ id: 'conn-1', provider: 'presidio', onError: 'yes' }, 'failure mode must be one of'],
    ])('refuses the guardrail %j', (guardrail, error) => {
      expect(nodeError({ ...guard, guardrail })).toContain(error);
    });

    it('names the step by its label in a guardrail error', () => {
      const node = { ...guard, label: 'Check', guardrail: { id: '', provider: 'presidio' } };
      expect(nodeError(node)).toBe('Check guardrail is missing');
    });

    it.each([
      [{ detectors: ['dna'] }, 'detector must be one of'],
      [{ action: 'warn' }, 'action must be one of'],
      [{ ai: 'yes' }, 'detection model must be an object'],
      [{ ai: { kinds: ['pet'], onError: 'block' } }, 'kind must be one of'],
      [{ ai: {} }, 'failure mode must be one of'],
      [{ terms: Array(101).fill('ab') }, 'at most 100 entries'],
      [{ terms: ['Jane', ' X '] }, 'word is shorter than 2 characters'],
      [{ message: 'x'.repeat(501) }, 'longer than 500'],
    ])('refuses %j', (over, error) => {
      expect(nodeError({ ...guard, ...over })).toContain(error);
    });
  });

  describe('inference and block', () => {
    it('works out the source of a workflow saved without one', () => {
      expect(parseNode({ type: 'inference' })).toMatchObject({ source: 'routing', metadata: {} });
      expect(parseNode({ type: 'inference', route })).toMatchObject({ source: 'model' });
      expect(nodeError({ type: 'inference', source: 'magic' })).toContain('model must be one of');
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
