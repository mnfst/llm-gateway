import { describe, expect, it } from 'vitest';
import {
  createDecisionNode,
  createGuardNode,
  createInferenceNode,
  startNode,
  workflow,
  type GuardrailConnection,
  type WorkflowDecisionNode,
  type WorkflowGuardNode,
} from 'manifest-shared';
import {
  connectionGone,
  connectionIssues,
  stepConnectionGone,
  stepConnectionId,
} from '../../src/services/workflow-connections';

const connection = (id: string) => ({ id }) as GuardrailConnection;
const guard: WorkflowGuardNode = {
  ...createGuardNode('mask'),
  label: 'Mask',
  guardrail: { id: 'g1', provider: 'presidio', timeoutMs: 8000, onError: 'block' },
  outputs: { next: 'ask' },
};
const decision: WorkflowDecisionNode = {
  ...createDecisionNode('ask'),
  label: '',
  decision: { id: 'd1', provider: 'vercel_ai_gateway', model: null, timeoutMs: 5000 },
  outputs: { yes: 'model', unsure: 'model', no: 'model' },
};
const model = createInferenceNode('model', null);
const flow = workflow([startNode('mask'), guard, decision, model]);

describe('the connection of a step', () => {
  it('reads the id a Guardrail or a Decision step picked', () => {
    expect(stepConnectionId(guard)).toBe('g1');
    expect(stepConnectionId(decision)).toBe('d1');
    expect(stepConnectionId(createGuardNode('g'))).toBeNull();
    expect(stepConnectionId(createDecisionNode('d'))).toBeNull();
    expect(stepConnectionId(model)).toBeNull();
  });

  it('is only said gone once the list of connections is known', () => {
    expect(connectionGone('g1', undefined)).toBe(false);
    expect(connectionGone('g1', null)).toBe(false);
    expect(connectionGone(null, [])).toBe(false);
    expect(connectionGone('g1', [connection('g1')])).toBe(false);
    expect(connectionGone('g1', [connection('other')])).toBe(true);
    expect(stepConnectionGone(guard, [])).toBe(true);
    expect(stepConnectionGone(model, [])).toBe(false);
  });
});

describe('connectionIssues', () => {
  it('asks for another guardrail or decision model on the steps that lost theirs', () => {
    expect(connectionIssues(flow, [connection('g1'), connection('d1')])).toEqual([]);
    expect(connectionIssues(flow, undefined)).toEqual([]);
    expect(connectionIssues(flow, [])).toEqual([
      {
        nodeId: 'mask',
        port: null,
        code: 'missing_guardrail',
        message: 'Mask: its guardrail is no longer connected, choose another one',
      },
      {
        nodeId: 'ask',
        port: null,
        code: 'missing_decision',
        message: 'Decision: its decision model is no longer connected, choose another one',
      },
    ]);
  });
});
