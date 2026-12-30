import {
  createBlockNode,
  createClassifierNode,
  createConditionNode,
  createDefaultWorkflow,
  createGuardNode,
  createInferenceNode,
  createMaskingWorkflow,
  createPrivacyWorkflow,
  createRestoreNode,
  createSecretBlockWorkflow,
  type ModelRoute,
  type WorkflowDefinition,
  type WorkflowNode,
} from 'manifest-shared';
import { WorkflowRequestTexts } from '../workflow-body-text';
import { completeWorkflow } from '../workflow-answer-steps';
import { runWorkflow } from '../workflow-engine';
import type { WorkflowInput } from '../workflow-steps';

const route = (model: string): ModelRoute => ({ provider: 'openai', authType: 'api_key', model });
const routes = { standard: route('std'), private: route('priv'), classifier: route('judge') };
const usage = { calls: 1, inputTokens: 10, outputTokens: 1, costUsd: 0.5 };

const inputOf = (content: string, over: Partial<WorkflowInput> = {}): WorkflowInput => ({
  metadata: {},
  headers: {},
  texts: new WorkflowRequestTexts(
    { messages: [{ role: 'user', content }] },
    undefined,
    'chat_completions',
  ),
  ...over,
});
const flow = (...nodes: WorkflowNode[]): WorkflowDefinition => ({
  version: 1,
  start: 'request',
  nodes: [
    { id: 'request', type: 'start', label: 'Request', outputs: { next: nodes[0]?.id ?? null } },
    ...nodes,
  ],
});

describe('workflow engine', () => {
  const classify = jest.fn();
  const detect = jest.fn();
  const check = jest.fn();
  const decide = jest.fn();
  const deps = { classify, detect, check, decide };
  const path = (steps: { nodeId: string; output: string | null }[]) =>
    steps.map((step) => `${step.nodeId}:${step.output}`);

  beforeEach(() => jest.resetAllMocks());

  it('walks the default workflow to the routing of the key', async () => {
    const { result, after } = await runWorkflow(createDefaultWorkflow(), inputOf('hi'), deps);
    expect(result).toMatchObject({
      outcome: 'model',
      inferenceNodeId: 'model',
      route: null,
      blocked: null,
      error: null,
      masked: 0,
    });
    expect(result.steps[1]).toMatchObject({
      nodeId: 'model',
      type: 'inference',
      phase: 'request',
      detail: { source: 'routing', provider: null, model: null },
    });
    expect(after).toEqual([]);
  });

  it('masks the request, then adds the Restore step once the answer is out', async () => {
    const input = inputOf('mail jane@acme.com');
    const walk = await runWorkflow(createMaskingWorkflow(), input, deps);
    expect(input.texts.read()[0].text).toBe('mail [EMAIL_1]');
    expect(walk.vault.byPlaceholder.get('[EMAIL_1]')).toBe('jane@acme.com');
    expect(walk.result.masked).toBe(1);
    expect(walk.after.map((node) => node.id)).toEqual(['restore']);

    completeWorkflow(walk, 2);
    expect(walk.result.restored).toBe(2);
    expect(path(walk.result.steps)).toEqual([
      'request:next',
      'mask:next',
      'model:next',
      'restore:next',
    ]);
    expect(walk.result.steps[3]).toMatchObject({
      phase: 'response',
      durationMs: 0,
      detail: { restored: 2 },
    });
    expect(JSON.stringify(walk.result)).not.toContain('jane');
  });

  it('adds nothing when no step runs on the answer', async () => {
    const walk = await runWorkflow(createDefaultWorkflow(), inputOf('hi'), deps);
    completeWorkflow(walk, 3);
    expect(walk.result.steps).toHaveLength(2);
    expect(walk.result.restored).toBe(0);
  });

  it('ends blocked on a guardrail, without counting masked values', async () => {
    const { result, after } = await runWorkflow(
      createSecretBlockWorkflow(),
      inputOf('card 4111 1111 1111 1111'),
      deps,
    );
    expect(result).toMatchObject({
      outcome: 'blocked',
      masked: 0,
      inferenceNodeId: null,
      blocked: { nodeId: 'secrets', message: expect.stringContaining('card number') },
    });
    expect(path(result.steps)).toEqual(['request:next', 'secrets:null']);
    expect(after).toEqual([]);
  });

  it('ends blocked on a Block step', async () => {
    const block = { ...createBlockNode('stop'), message: 'No.' };
    const { result } = await runWorkflow(flow(block), inputOf('hi'), deps);
    expect(result.blocked).toEqual({ nodeId: 'stop', message: 'No.' });
    expect(result.outcome).toBe('blocked');
  });

  describe('branches', () => {
    const privacy = createPrivacyWorkflow(routes);

    it('takes the true branch of a condition on metadata, and returns the metadata', async () => {
      const input = inputOf('hi', { metadata: { private: 'True' } });
      const { result } = await runWorkflow(privacy, input, deps);
      expect(path(result.steps)[1]).toBe('already-private:true');
      expect(result.steps[1].detail).toEqual({ source: 'metadata', key: 'private', matched: true });
      expect(result.route).toEqual(routes.private);
      expect(result.metadata).toEqual({ private: 'true' });
      expect(classify).not.toHaveBeenCalled();
    });

    it('reads a header for a condition on a header', async () => {
      const node = {
        ...createConditionNode('team'),
        source: 'header' as const,
        key: 'x-team',
        operator: 'exists' as const,
        outputs: { true: 'model', false: null },
      };
      const definition = flow(node, createInferenceNode('model', null));
      const known = await runWorkflow(
        definition,
        inputOf('hi', { headers: { 'x-team': 'a' } }),
        deps,
      );
      expect(known.result.outcome).toBe('model');
      const unknown = await runWorkflow(definition, inputOf('hi'), deps);
      expect(unknown.result).toMatchObject({
        outcome: 'error',
        error: 'The "false" branch of "If" is not connected.',
      });
    });

    it.each(['metadata', 'header'] as const)('finds no built-in property in %s', async (source) => {
      const outputs = { true: null, false: 'model' };
      const node = { ...createConditionNode('c'), source, key: 'constructor', outputs };
      const definition = flow({ ...node, operator: 'exists' }, createInferenceNode('model', null));
      const { result } = await runWorkflow(definition, inputOf('hi'), deps);
      expect(path(result.steps)[1]).toBe('c:false');
    });

    it.each([
      [0.131, 'yes', 'private'],
      [0.13, 'no', 'standard'],
    ])('compares the score %d with the threshold: %s', async (score, output, model) => {
      classify.mockResolvedValue({ score, scores: [score, 0], usage });
      const { result } = await runWorkflow(privacy, inputOf(' I feel ill '), deps);
      expect(classify).toHaveBeenCalledWith(
        expect.objectContaining({ id: 'privacy-check', route: routes.classifier }),
        'I feel ill',
      );
      expect(result.inferenceNodeId).toBe(model);
      expect(result.steps[2]).toMatchObject({
        output,
        detail: {
          score,
          verdict: output,
          model: 'judge',
          tokens: 11,
          scores: `${score.toFixed(3)}, 0.000`,
        },
      });
      expect(result.usage).toEqual(usage);
    });

    it('cuts a long message before it is classified', async () => {
      classify.mockResolvedValue({ score: 0 });
      await runWorkflow(privacy, inputOf('x'.repeat(30_000)), deps);
      expect(classify.mock.calls[0][1]).toHaveLength(24_000);
    });

    it('answers no without a call when the user wrote nothing', async () => {
      const { result } = await runWorkflow(privacy, inputOf('  '), deps);
      expect(result.steps[2]).toMatchObject({ output: 'no', detail: { skipped: 'no_message' } });
      expect(classify).not.toHaveBeenCalled();
    });

    it.each([[NaN], [-0.1], [1.1], ['1']])('fails on the unusable score %p', async (score) => {
      classify.mockResolvedValue({ score });
      const { result } = await runWorkflow(privacy, inputOf('hi'), deps);
      expect(result.steps[2]).toMatchObject({ output: 'yes', detail: { failed: 'unreadable' } });
    });

    it('takes the failure branch when the model fails, without leaking the message', async () => {
      classify.mockRejectedValue(new Error('Bad key sk-123'));
      const { result } = await runWorkflow(privacy, inputOf('hi'), deps);
      expect(result.steps[2]).toMatchObject({
        output: 'yes',
        detail: { score: null, verdict: 'yes', failed: 'error' },
      });
      expect(result.outcome).toBe('model');
    });

    it('takes the failure branch when no model is chosen', async () => {
      const definition = createPrivacyWorkflow({ ...routes, classifier: null });
      const { result } = await runWorkflow(definition, inputOf('hi'), deps);
      expect(result.steps[2].detail).toMatchObject({ failed: 'no_model', model: null });
    });
  });

  it('adds up the usage of the steps; one unknown price makes the cost unknown', async () => {
    classify
      .mockResolvedValueOnce({ score: 0, usage })
      .mockResolvedValueOnce({ score: 0, usage: { ...usage, costUsd: null } })
      .mockResolvedValueOnce({ score: 0, usage });
    const check = (id: string, next: string) => ({
      ...createClassifierNode(id),
      route: routes.classifier,
      outputs: { yes: null, no: next },
    });
    const model = createInferenceNode('model', null);
    const definition = flow(check('a', 'b'), check('b', 'c'), check('c', 'model'), model);
    const { result } = await runWorkflow(definition, inputOf('hi'), deps);
    expect(result.usage).toEqual({ calls: 3, inputTokens: 30, outputTokens: 3, costUsd: null });
  });

  describe('broken workflows', () => {
    it('reports a missing request step', async () => {
      const definition = { ...createDefaultWorkflow(), start: 'gone' };
      const { result } = await runWorkflow(definition, inputOf('hi'), deps);
      expect(result).toMatchObject({
        outcome: 'error',
        error: 'The workflow has no request step.',
      });
    });

    it('names a step without a label by its id', async () => {
      const guard = { ...createGuardNode('g'), label: '' };
      const { result } = await runWorkflow(flow(guard), inputOf('hi'), deps);
      expect(result.error).toBe('The "next" branch of "g" is not connected.');
      expect(path(result.steps)).toEqual(['request:next', 'g:next']);
    });

    it('stops a loop', async () => {
      const guard = { ...createGuardNode('g'), outputs: { next: 'g' } };
      const { result } = await runWorkflow(flow(guard), inputOf('hi'), deps);
      expect(result.error).toBe('The workflow did not reach a model.');
    });

    it('refuses a Restore step before the model', async () => {
      const { result } = await runWorkflow(flow(createRestoreNode('r')), inputOf('hi'), deps);
      expect(result.error).toBe('"Restore data" can only run after a model.');
      const unnamed = { ...createRestoreNode('r'), label: '' };
      const second = await runWorkflow(flow(unnamed), inputOf('hi'), deps);
      expect(second.result.error).toBe('"r" can only run after a model.');
    });

    it('ends on an error when a step breaks, without leaking why', async () => {
      const input = inputOf('hi');
      jest.spyOn(input.texts, 'read').mockImplementation(() => {
        throw new Error('Bad text jane@acme.com');
      });
      const { result, after } = await runWorkflow(createMaskingWorkflow(), input, deps);
      expect(result).toMatchObject({
        outcome: 'error',
        error: '"Mask personal data" failed (error).',
        inferenceNodeId: null,
      });
      expect(path(result.steps)).toEqual(['request:next']);
      expect(after).toEqual([]);
    });

    it('ends on an error when the workflow itself cannot be read', async () => {
      const broken = { version: 1, start: 'request' } as unknown as WorkflowDefinition;
      const { result } = await runWorkflow(broken, inputOf('hi'), deps);
      expect(result).toMatchObject({ outcome: 'error', error: 'The workflow failed (error).' });
    });
  });
});
