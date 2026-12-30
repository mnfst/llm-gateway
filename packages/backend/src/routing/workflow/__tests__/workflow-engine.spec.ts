import {
  createBlockNode,
  createDefaultWorkflow,
  createGuardNode,
  createInferenceNode,
  createMaskingWorkflow,
  type GuardrailCheckResult,
  type GuardrailEntity,
  type WorkflowDefinition,
  type WorkflowGuardNode,
  type WorkflowGuardrailRef,
  type WorkflowNode,
} from 'manifest-shared';
import { WorkflowRequestTexts } from '../workflow-request-texts';
import { completeWorkflow } from '../workflow-answer-steps';
import { runWorkflow } from '../workflow-engine';
import * as guardrailSteps from '../workflow-guardrail';
import type { WorkflowInput } from '../workflow-steps';

const usage = { calls: 1, inputTokens: 10, outputTokens: 1, costUsd: 0.5 };
const presidio: WorkflowGuardrailRef = {
  id: 'conn-2',
  provider: 'presidio',
  timeoutMs: 1000,
  onError: 'block',
};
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
/** What the connected guardrail answers when it reports these values. */
const found = (...entities: GuardrailEntity[]): GuardrailCheckResult => ({
  flagged: entities.length > 0,
  categories: [],
  entities,
});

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

describe('workflow engine', () => {
  const check = jest.fn();
  const decide = jest.fn();
  const deps = { check, decide };
  const path = (steps: { nodeId: string; output: string | null }[]) =>
    steps.map((step) => `${step.nodeId}:${step.output}`);

  beforeEach(() => {
    jest.resetAllMocks();
    check.mockResolvedValue(found());
  });
  afterEach(() => jest.restoreAllMocks());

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
    check.mockResolvedValue(found({ type: 'EMAIL_ADDRESS', value: 'jane@acme.com' }));
    const walk = await runWorkflow(masking(), input, deps);
    expect(check).toHaveBeenCalledWith(presidio, {
      texts: ['mail jane@acme.com'],
      roles: ['user'],
      phase: 'request',
    });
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
    const input = inputOf('card 4111 1111 1111 1111');
    check.mockResolvedValue(found({ type: 'CREDIT_CARD', value: '4111 1111 1111 1111' }));
    const guard = guardNode('cards', {
      action: 'block',
      message: 'No card number here.',
      outputs: { next: 'model' },
    });
    const definition = flow(guard, createInferenceNode('model', null));
    const { result, after } = await runWorkflow(definition, input, deps);
    expect(result).toMatchObject({
      outcome: 'blocked',
      masked: 0,
      inferenceNodeId: null,
      blocked: { nodeId: 'cards', message: 'No card number here.' },
    });
    expect(result.steps[1].detail).toMatchObject({ found: 1, blocked: true });
    expect(path(result.steps)).toEqual(['request:next', 'cards:null']);
    expect(after).toEqual([]);
    expect(input.texts.changed()).toBe(false);
  });

  it('counts what a guardrail removed for good as masked', async () => {
    const input = inputOf('jane@acme.com wrote to jane@acme.com');
    check.mockResolvedValue(found({ type: 'EMAIL_ADDRESS', value: 'jane@acme.com' }));
    const guard = guardNode('g', { action: 'redact', outputs: { next: 'model' } });
    const walk = await runWorkflow(flow(guard, createInferenceNode('model', null)), input, deps);
    expect(input.texts.read()[0].text).toBe('[EMAIL] wrote to [EMAIL]');
    expect(walk.result).toMatchObject({ outcome: 'model', masked: 2 });
    expect(walk.vault.byPlaceholder.size).toBe(0);
  });

  // Good test: the gateway checks nothing by itself, so a step nobody gave a guardrail to
  // must stop the request and never let it reach the model unchecked.
  it('fails on a Guardrail step that has no guardrail, and sends nothing to a model', async () => {
    const input = inputOf('mail jane@acme.com');
    const { result, after } = await runWorkflow(createMaskingWorkflow(), input, deps);
    expect(result).toMatchObject({
      outcome: 'error',
      error: '"Mask personal data" failed (no_guardrail).',
      inferenceNodeId: null,
      route: null,
      masked: 0,
    });
    expect(path(result.steps)).toEqual(['request:next']);
    expect(after).toEqual([]);
    expect(check).not.toHaveBeenCalled();
    expect(input.texts.changed()).toBe(false);
  });

  it('ends blocked on a Block step', async () => {
    const block = { ...createBlockNode('stop'), message: 'No.' };
    const { result } = await runWorkflow(flow(block), inputOf('hi'), deps);
    expect(result.blocked).toEqual({ nodeId: 'stop', message: 'No.' });
    expect(result.outcome).toBe('blocked');
  });

  describe('usage of the steps', () => {
    const guard = (id: string, next: string) => guardNode(id, { outputs: { next } });
    const model = createInferenceNode('model', null);
    const definition = flow(guard('a', 'b'), guard('b', 'c'), guard('c', 'model'), model);
    /** No step reports usage today: the outcome of each Guardrail step is given one here. */
    const stepsReport = (...usages: (typeof usage | { costUsd: null } | undefined)[]) => {
      const run = jest.spyOn(guardrailSteps, 'runConnectedGuard');
      for (const reported of usages) {
        run.mockResolvedValueOnce({
          output: 'next',
          detail: {},
          usage: reported && { ...usage, ...reported },
        });
      }
    };

    it('adds up what each step reports, and nothing for a step that reports none', async () => {
      stepsReport(usage, undefined, usage);
      const { result } = await runWorkflow(definition, inputOf('hi'), deps);
      expect(result.usage).toEqual({ calls: 2, inputTokens: 20, outputTokens: 2, costUsd: 1 });
    });

    it('makes the cost unknown as soon as one price is', async () => {
      stepsReport(usage, { costUsd: null }, usage);
      const { result } = await runWorkflow(definition, inputOf('hi'), deps);
      expect(result.usage).toEqual({ calls: 3, inputTokens: 30, outputTokens: 3, costUsd: null });
    });

    it('is empty when the steps only called connected services', async () => {
      const { result } = await runWorkflow(definition, inputOf('hi'), deps);
      expect(check).toHaveBeenCalledTimes(3);
      expect(result.usage).toEqual({ calls: 0, inputTokens: 0, outputTokens: 0, costUsd: 0 });
    });
  });
});
