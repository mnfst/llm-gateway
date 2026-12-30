import {
  createDefaultWorkflow,
  createGuardNode,
  type WorkflowDefinition,
  type WorkflowGuardrailRef,
} from 'manifest-shared';
import { settlePendingWork } from '../../../common/utils/pending-work';
import { GuardrailCheckError } from '../../../guardrails/guardrail-check.types';
import type { DecisionService } from '../../../guardrails/decisions/decision.service';
import type { GuardrailCheckService } from '../../../guardrails/guardrail-check.service';
import type { WorkflowRunService } from '../../workflow/workflow-run.service';
import type { WorkflowReviewService } from '../../workflow/workflow-review.service';
import type { WorkflowService } from '../../workflow/workflow.service';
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
  const decide = jest.fn();
  const keep = jest.fn();
  const record = jest.fn();
  const getActive = jest.fn();
  const runtime = new WorkflowRuntimeService(
    { getActive } as unknown as WorkflowService,
    { record } as unknown as WorkflowRunService,
    { check } as unknown as GuardrailCheckService,
    { decide } as unknown as DecisionService,
    { keep } as unknown as WorkflowReviewService,
  );
  const begin = async (): Promise<WorkflowExecution> => {
    const args = { agentId: 'a', tenantId: 't', body, apiMode: 'chat_completions' as const };
    return (await runtime.begin(args))!;
  };

  beforeEach(() => {
    jest.resetAllMocks();
    getActive.mockResolvedValue({ definition: guardedWorkflow() });
    check.mockResolvedValue(clean);
    record.mockResolvedValue(undefined);
  });
  afterEach(() => jest.restoreAllMocks());

  it('checks the request, then the answer, with the connection of the tenant', async () => {
    const execution = await begin();
    expect(check).toHaveBeenLastCalledWith(
      't',
      'conn-1',
      { texts: ['hi there'], roles: ['user'], phase: 'request' },
      { timeoutMs: 4321, signal: undefined },
    );
    expect(await runtime.checkAnswer(execution, 'hello')).toBeNull();
    expect(check).toHaveBeenLastCalledWith(
      't',
      'conn-1',
      { texts: ['hello'], phase: 'response', userText: 'hi there' },
      { timeoutMs: 4321, signal: undefined },
    );
  });

  // Good test: a caller who is gone must not keep a guardrail busy, before or after the model.
  it('hands the calls the signal that says the caller is gone', async () => {
    const request = new AbortController();
    const args = { agentId: 'a', tenantId: 't', body, apiMode: 'chat_completions' as const };
    const execution = (await runtime.begin({ ...args, signal: request.signal }))!;
    expect(check.mock.calls[0][3]).toEqual({ timeoutMs: 4321, signal: request.signal });
    const response = new AbortController();
    await runtime.checkAnswer(execution, 'hello', response.signal);
    expect(check.mock.calls[1][3]).toEqual({ timeoutMs: 4321, signal: response.signal });
  });

  // Good test: the run is written after the response is over; a shutdown must wait for it.
  it('keeps a shutdown waiting until the run is recorded', async () => {
    let written: () => void = () => undefined;
    record.mockReturnValue(new Promise<void>((resolve) => (written = resolve)));
    runtime.finish(await begin(), 0);
    expect(await settlePendingWork(5)).toBe(1);
    written();
    expect(await settlePendingWork(1000)).toBe(0);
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
