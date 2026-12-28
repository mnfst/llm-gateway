import {
  createDefaultWorkflow,
  createGuardNode,
  type WorkflowDefinition,
  type WorkflowGuardrailRef,
} from 'manifest-shared';
import { GuardrailCheckError } from '../../../guardrails/guardrail-check.types';
import type { GuardrailCheckService } from '../../../guardrails/guardrail-check.service';
import type { WorkflowRunService } from '../../workflow/workflow-run.service';
import type { WorkflowService } from '../../workflow/workflow.service';
import type { WorkflowModelCaller } from '../workflow-model-caller';
import { WorkflowRuntimeService, type WorkflowExecution } from '../workflow-runtime.service';

const ref: WorkflowGuardrailRef = {
  id: 'conn-1',
  provider: 'llama_guard',
  timeoutMs: 4321,
  onError: 'block',
};
const clean = { flagged: false, categories: [], entities: [] };
const body = { messages: [{ role: 'user', content: 'hi there' }] };

/** Request, guardrail, model, guardrail. */
function guardedWorkflow(): WorkflowDefinition {
  const base = createDefaultWorkflow();
  const guard = (id: string, next: string | null) => ({
    ...createGuardNode(id),
    message: `Stopped by ${id}`,
    guardrail: ref,
    outputs: { next },
  });
  const nodes = base.nodes.map((node) => {
    if (node.type === 'start') return { ...node, outputs: { next: 'in' } };
    return node.type === 'inference' ? { ...node, outputs: { next: 'out' } } : node;
  });
  return { ...base, nodes: [...nodes, guard('in', 'model'), guard('out', null)] };
}

describe('WorkflowRuntimeService with connected guardrails', () => {
  const check = jest.fn();
  const record = jest.fn();
  const getActive = jest.fn();
  const runtime = new WorkflowRuntimeService(
    { getActive } as unknown as WorkflowService,
    { record } as unknown as WorkflowRunService,
    {} as WorkflowModelCaller,
    { check } as unknown as GuardrailCheckService,
  );
  const begin = async (): Promise<WorkflowExecution> => {
    const args = { agentId: 'a', tenantId: 't', body, apiMode: 'chat_completions' as const };
    return (await runtime.begin(args))!;
  };

  beforeEach(() => {
    jest.resetAllMocks();
    getActive.mockResolvedValue({ definition: guardedWorkflow() });
    check.mockResolvedValue(clean);
  });
  afterEach(() => jest.restoreAllMocks());

  it('checks the request, then the answer, with the connection of the tenant', async () => {
    const timeout = jest.spyOn(AbortSignal, 'timeout');
    const execution = await begin();
    expect(check).toHaveBeenLastCalledWith(
      't',
      'conn-1',
      { texts: ['hi there'], phase: 'request' },
      expect.any(AbortSignal),
    );
    expect(await runtime.checkAnswer(execution, 'hello')).toBeNull();
    expect(check).toHaveBeenLastCalledWith(
      't',
      'conn-1',
      { texts: ['hello'], phase: 'response', userText: 'hi there' },
      expect.any(AbortSignal),
    );
    expect(timeout.mock.calls).toEqual([[4321], [4321]]);
    expect(check.mock.calls[1][3]).toBe(timeout.mock.results[1].value);
  });

  it('returns the message of the guardrail that stops the answer, and records it once', async () => {
    const execution = await begin();
    check.mockResolvedValue({ ...clean, flagged: true });
    expect(await runtime.checkAnswer(execution, 'bad')).toBe('Stopped by out');
    runtime.finish(execution, 0);
    runtime.finish(execution, 0);
    expect(record).toHaveBeenCalledTimes(1);
    expect(record.mock.calls[0][3]).toMatchObject({
      outcome: 'blocked',
      blocked: { nodeId: 'out' },
    });
  });

  it.each([
    ['the reason of a failed check', new GuardrailCheckError('http_429'), 'http_429'],
    ['nothing of an unexpected error', new Error('secret_text'), 'error'],
  ])('traces %s', async (_, error, failed) => {
    const execution = await begin();
    check.mockRejectedValue(error);
    expect(await runtime.checkAnswer(execution, 'x')).toContain('could not be checked');
    expect(execution.walk.answerSteps?.get('out')?.detail).toMatchObject({ failed });
  });
});
