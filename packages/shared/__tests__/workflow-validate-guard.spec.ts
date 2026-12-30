import { DECISION_PROVIDER_IDS, GUARDRAIL_CHECK_PROVIDER_IDS } from '../src/guardrails';
import { WORKFLOW_LIMITS, parseWorkflowDefinition } from '../src/workflow-validate';

type Raw = Record<string, unknown>;

const start = { id: 'request', type: 'start', outputs: { next: 'n' } };
const wrap = (node: Raw) => ({
  version: 1,
  start: 'request',
  nodes: [start, { id: 'n', ...node }],
});
/** Parses a workflow made of the request step and one more. */
const parseNode = (node: Raw) => {
  const result = parseWorkflowDefinition(wrap(node));
  if (!result.ok) throw new Error(result.error);
  return result.definition.nodes[1];
};
const nodeError = (node: Raw): string => {
  const result = parseWorkflowDefinition(wrap(node));
  if (result.ok) throw new Error('expected a parse error');
  return result.error;
};

const route = { provider: 'openai', authType: 'api_key', model: 'm' };
const guard = { type: 'guard', action: 'mask' };

describe('parseWorkflowDefinition: guardrail step', () => {
  it('fills in the defaults: no guardrail yet, no message', () => {
    const bare = { id: 'n', type: 'guard', label: '', guardrail: null, action: 'mask' };
    expect(parseNode(guard)).toEqual({
      ...bare,
      reads: 'conversation',
      files: 'pass',
      message: '',
      outputs: { next: null },
    });
    expect(parseNode({ ...guard, guardrail: null })).toEqual(parseNode(guard));
  });

  // Good test: a guardrail reads text; a step saved before the setting existed lets files through.
  it('lets a request with a file through unless the step says to stop it', () => {
    expect(parseNode(guard)).toMatchObject({ files: 'pass' });
    expect(parseNode({ ...guard, files: 'pass' })).toMatchObject({ files: 'pass' });
    expect(parseNode({ ...guard, files: 'block' })).toMatchObject({ files: 'block' });
    expect(nodeError({ ...guard, files: 'scan' })).toBe(
      'Step "n" files must be one of: pass, block',
    );
  });

  // Good test: a draft saved when the gateway had patterns of its own must still load, and
  // must not keep a way to check without a connected guardrail.
  it('drops what an older draft checked with by itself, valid or not', () => {
    const ai = { route, kinds: ['person'], timeoutMs: 99_999, onError: 'continue' };
    const older = { ...guard, detectors: ['email', 'email'], terms: ['Jane', ' Jane '], ai };
    const read = parseNode(older);
    expect(read).toEqual(parseNode(guard));
    for (const field of ['detectors', 'terms', 'ai']) expect(read).not.toHaveProperty(field);
    const broken = { ...guard, detectors: ['dna'], terms: Array(500).fill('x'), ai: 'yes' };
    expect(parseNode(broken)).toEqual(parseNode(guard));
  });

  it('reads the whole conversation unless the step says otherwise', () => {
    expect(parseNode({ ...guard, action: 'block' })).toMatchObject({ reads: 'conversation' });
    expect(parseNode({ ...guard, action: 'block', reads: 'latest' })).toMatchObject({
      reads: 'latest',
    });
    expect(parseNode({ ...guard, action: 'block', reads: 'conversation' })).toMatchObject({
      reads: 'conversation',
    });
  });

  // Good test: a value of an earlier turn must not leave because only the last one was read.
  it.each(['mask', 'redact'])(
    'reads the whole conversation of a step that is set to %s, whatever it asks',
    (action) => {
      expect(parseNode({ ...guard, action, reads: 'latest' })).toMatchObject({
        action,
        reads: 'conversation',
      });
    },
  );

  it.each(['mask', 'block'])('refuses a step set to %s that reads "all"', (action) => {
    expect(nodeError({ ...guard, action, reads: 'all' })).toBe(
      'Step "n" scope must be one of: conversation, latest',
    );
  });

  it('keeps the guardrail of an older draft that also had patterns', () => {
    const guardrail = { id: 'conn-1', provider: 'presidio', onError: 'block' };
    expect(parseNode({ ...guard, guardrail, detectors: ['email'] })).toEqual({
      ...parseNode(guard),
      guardrail: { ...guardrail, timeoutMs: WORKFLOW_LIMITS.serviceTimeoutDefault },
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
    expect(expected).toBeGreaterThanOrEqual(WORKFLOW_LIMITS.serviceTimeoutMin);
    expect(expected).toBeLessThanOrEqual(WORKFLOW_LIMITS.serviceTimeoutMax);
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
    [{ action: 'warn' }, 'action must be one of'],
    [{ action: undefined }, 'action must be one of'],
    [{ message: 'x'.repeat(501) }, 'longer than 500'],
    [{ message: 3 }, 'message must be text'],
  ])('refuses %j', (over, error) => {
    expect(nodeError({ ...guard, ...over })).toContain(error);
  });
});
