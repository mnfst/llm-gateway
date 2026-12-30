import {
  createConditionNode,
  createDefaultWorkflow,
  createGuardNode,
  createInferenceNode,
  createMaskingWorkflow,
  createPrivacyWorkflow,
  createRestoreNode,
  type ModelRoute,
  type WorkflowDefinition,
  type WorkflowGuardNode,
  type WorkflowGuardrailRef,
  type WorkflowNode,
} from 'manifest-shared';
import { runWorkflow } from '../workflow-engine';
import { WorkflowRequestTexts } from '../workflow-request-texts';
import type { WorkflowInput } from '../workflow-steps';

const route = (model: string): ModelRoute => ({ provider: 'openai', authType: 'api_key', model });
const routes = { standard: route('std'), private: route('priv') };
const ref = { id: 'conn-1', provider: 'vercel_ai_gateway' as const, model: null, timeoutMs: 1000 };
const presidio: WorkflowGuardrailRef = {
  id: 'conn-2',
  provider: 'presidio',
  timeoutMs: 1000,
  onError: 'block',
};
const clean = { flagged: false, categories: [], entities: [] };
/** A Guardrail step whose guardrail has been picked. */
const guardNode = (id: string, over: Partial<WorkflowGuardNode> = {}): WorkflowGuardNode => ({
  ...createGuardNode(id),
  guardrail: presidio,
  ...over,
});
/** The masking template, its guardrail picked. */
const masking = (): WorkflowDefinition => {
  const template = createMaskingWorkflow();
  const nodes = template.nodes.map((node) =>
    node.type === 'guard' ? { ...node, guardrail: presidio } : node,
  );
  return { ...template, nodes };
};

const inputOf = (content: string, over: Partial<WorkflowInput> = {}): WorkflowInput => ({
  metadata: {},
  headers: {},
  tags: {},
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

describe('workflow engine: branches and broken workflows', () => {
  const check = jest.fn();
  const decide = jest.fn();
  const deps = { check, decide };
  const path = (steps: { nodeId: string; output: string | null }[]) =>
    steps.map((step) => `${step.nodeId}:${step.output}`);

  beforeEach(() => {
    jest.resetAllMocks();
    check.mockResolvedValue(clean);
  });

  describe('branches', () => {
    const template = createPrivacyWorkflow(routes);
    /** The privacy template, its decision model picked. */
    const privacy: WorkflowDefinition = {
      ...template,
      nodes: template.nodes.map((node) =>
        node.type === 'decision' ? { ...node, decision: ref } : node,
      ),
    };

    it('takes the true branch of a condition on metadata, and returns the metadata', async () => {
      const input = inputOf('hi', { metadata: { private: 'True' } });
      const { result } = await runWorkflow(privacy, input, deps);
      expect(path(result.steps)[1]).toBe('already-private:true');
      expect(result.steps[1].detail).toEqual({ source: 'metadata', key: 'private', matched: true });
      expect(result.route).toEqual(routes.private);
      expect(result.metadata).toEqual({ private: 'true' });
      expect(decide).not.toHaveBeenCalled();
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

    // Good test: a tag is set by whoever manages the key. What the caller sends under the same
    // name, as a header or as metadata, must not take the branch of the tag.
    it('reads a tag of the key for a condition on a tag, never what the caller sent', async () => {
      const node = {
        ...createConditionNode('team'),
        source: 'tag' as const,
        key: 'team',
        value: 'legal',
        outputs: { true: 'model', false: 'other' },
      };
      const definition = flow(
        node,
        createInferenceNode('model', null),
        createInferenceNode('other', null),
      );
      const tagged = await runWorkflow(
        definition,
        inputOf('hi', { tags: { team: 'legal' } }),
        deps,
      );
      expect(tagged.result.inferenceNodeId).toBe('model');
      expect(tagged.result.steps[1].detail).toEqual({ source: 'tag', key: 'team', matched: true });
      const sent = { headers: { team: 'legal' }, metadata: { team: 'legal' } };
      const spoofed = await runWorkflow(definition, inputOf('hi', sent), deps);
      expect(spoofed.result.inferenceNodeId).toBe('other');
    });

    it.each(['metadata', 'header', 'tag'] as const)(
      'finds no built-in property in %s',
      async (source) => {
        const outputs = { true: null, false: 'model' };
        const node = { ...createConditionNode('c'), source, key: 'constructor', outputs };
        const definition = flow(
          { ...node, operator: 'exists' },
          createInferenceNode('model', null),
        );
        const { result } = await runWorkflow(definition, inputOf('hi'), deps);
        expect(path(result.steps)[1]).toBe('c:false');
      },
    );

    it.each([
      [0.95, 'yes', 'private'],
      [0.5, 'unsure', 'private'],
      [0.1, 'no', 'standard'],
    ])('follows the branch of a decision of %d: %s', async (probability, output, model) => {
      const answer = { type: 'predicate', name: 'decision', probability };
      decide.mockResolvedValue({ answer, model: 'judge', tokens: 11 });
      const { result } = await runWorkflow(privacy, inputOf('I feel ill'), deps);
      expect(decide).toHaveBeenCalledWith(
        ref,
        expect.objectContaining({ type: 'predicate' }),
        'I feel ill',
      );
      expect(path(result.steps)[2]).toBe(`privacy-check:${output}`);
      expect(result.steps[2].detail).toMatchObject({
        probability,
        verdict: output,
        model: 'judge',
      });
      expect(result.inferenceNodeId).toBe(model);
      expect(result.outcome).toBe('model');
    });

    it('takes the unsure branch when the decision fails, without leaking the message', async () => {
      decide.mockRejectedValue(new Error('Bad key sk-123'));
      const { result } = await runWorkflow(privacy, inputOf('hi'), deps);
      expect(result.steps[2]).toMatchObject({
        output: 'unsure',
        detail: { verdict: 'unsure', failed: 'error' },
      });
      expect(result.inferenceNodeId).toBe('private');
    });

    it('takes the unsure branch when no decision model is chosen', async () => {
      const { result } = await runWorkflow(template, inputOf('hi'), deps);
      expect(result.steps[2].detail).toMatchObject({ failed: 'no_decision_model', model: null });
      expect(result.inferenceNodeId).toBe('private');
      expect(decide).not.toHaveBeenCalled();
    });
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
      const guard = guardNode('g', { label: '' });
      const { result } = await runWorkflow(flow(guard), inputOf('hi'), deps);
      expect(result.error).toBe('The "next" branch of "g" is not connected.');
      expect(path(result.steps)).toEqual(['request:next', 'g:next']);
    });

    it('stops a loop', async () => {
      const guard = guardNode('g', { outputs: { next: 'g' } });
      const { result } = await runWorkflow(flow(guard), inputOf('hi'), deps);
      expect(result.error).toBe('The workflow did not reach a model.');
      expect(check).toHaveBeenCalledTimes(2);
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
      const { result, after } = await runWorkflow(masking(), input, deps);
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
