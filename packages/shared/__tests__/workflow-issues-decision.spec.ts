import { DECISION_PROVIDER_IDS } from '../src/guardrail-types';
import type { WorkflowDecisionNode, WorkflowDefinition, WorkflowNode } from '../src/workflow';
import type { WorkflowDecisionRef } from '../src/workflow-decision';
import { workflowIssues } from '../src/workflow-issues';
import {
  createBlockNode,
  createConditionNode,
  createConditionRule,
  createDecisionNode,
  createInferenceNode,
  startNode,
  workflow,
} from '../src/workflow-templates';

const ref: WorkflowDecisionRef = {
  id: 'conn-1',
  provider: 'typesafe_jev',
  model: null,
  timeoutMs: 5000,
};
const flow = (...nodes: WorkflowNode[]): WorkflowDefinition =>
  workflow([startNode(nodes[0].id), ...nodes]);
const codes = (definition: WorkflowDefinition) =>
  workflowIssues(definition).map(({ nodeId, port, code }) => `${nodeId}/${port}/${code}`);
const messages = (definition: WorkflowDefinition) =>
  workflowIssues(definition).map((issue) => issue.message);
const model = createInferenceNode('m');
const options = (...values: string[]) => values.map((value) => ({ value, description: '' }));

/** A complete yes/no step before the model: every branch leads to the model. */
const before = (over: Partial<WorkflowDecisionNode> = {}): WorkflowDecisionNode => ({
  ...createDecisionNode('d'),
  decision: ref,
  instructions: 'Is it risky?',
  outputs: { yes: 'm', unsure: 'm', no: 'm' },
  ...over,
});
/** A complete step after the model. */
const after = (over: Partial<WorkflowDecisionNode> = {}): WorkflowDecisionNode => ({
  ...createDecisionNode('d', 'response'),
  decision: ref,
  instructions: 'Does the answer give advice?',
  ...over,
});
const first = { ...model, outputs: { next: 'd' } };
const blockNode = createBlockNode('b');

describe('workflowIssues: decision step', () => {
  describe('before the model', () => {
    it('finds nothing wrong with a complete step, whatever the decision model', () => {
      expect(workflowIssues(flow(before(), model))).toEqual([]);
      for (const provider of DECISION_PROVIDER_IDS) {
        expect(workflowIssues(flow(before({ decision: { ...ref, provider } }), model))).toEqual([]);
      }
    });

    it('asks a new step for its decision model, its question and its three branches', () => {
      expect(workflowIssues(flow(createDecisionNode('d')))).toEqual([
        {
          nodeId: 'd',
          port: null,
          code: 'missing_decision',
          message: 'Decision: choose the decision model that answers',
        },
        {
          nodeId: 'd',
          port: null,
          code: 'missing_question',
          message: 'Decision: write the question to ask',
        },
        {
          nodeId: 'd',
          port: 'yes',
          code: 'dangling_output',
          message: 'Decision: connect the "yes" branch',
        },
        {
          nodeId: 'd',
          port: 'unsure',
          code: 'dangling_output',
          message: 'Decision: connect the "unsure" branch',
        },
        {
          nodeId: 'd',
          port: 'no',
          code: 'dangling_output',
          message: 'Decision: connect the "no" branch',
        },
      ]);
    });

    it('reports each missing setting on its own, under the name of the step', () => {
      expect(codes(flow(before({ decision: null }), model))).toEqual(['d/null/missing_decision']);
      expect(messages(flow(before({ instructions: '', label: 'Risky?' }), model))).toEqual([
        'Risky?: write the question to ask',
      ]);
    });

    it('does not need the answers it only sends after the model', () => {
      expect(before()).toMatchObject({ message: '', reviewMessage: '' });
      expect(codes(flow(before(), model))).toEqual([]);
    });

    it('must say what happens when nobody can tell', () => {
      const outputs = { yes: 'm', unsure: null, no: 'm' };
      expect(codes(flow(before({ outputs }), model))).toEqual(['d/unsure/dangling_output']);
    });

    it.each([[[]], [['billing']]])('asks a choice with the options %j for two', (values) => {
      const choices = options(...values);
      const outputs = Object.fromEntries([...values, 'unsure'].map((port) => [port, 'm']));
      const node = before({ kind: 'choice', choices, outputs });
      expect(workflowIssues(flow(node, model))).toEqual([
        {
          nodeId: 'd',
          port: null,
          code: 'missing_choices',
          message: 'Decision: give at least two options to choose from',
        },
      ]);
    });

    it('wants every option of a choice connected, and its unsure branch', () => {
      const choices = options('billing', 'support');
      const connected = { billing: 'm', support: 'm', unsure: 'm' };
      const node = before({ kind: 'choice', choices, outputs: connected });
      expect(codes(flow(node, model))).toEqual([]);
      // The branches of the yes/no question it was are no branches of a choice.
      const stale = before({ kind: 'choice', choices });
      expect(codes(flow(stale, model))).toEqual([
        'd/billing/dangling_output',
        'd/support/dangling_output',
      ]);
      expect(messages(flow({ ...node, outputs: { billing: 'm', support: 'm' } }, model))).toEqual([
        'Decision: connect the "unsure" branch',
      ]);
    });

    it('reports a step set up for the answer, which has one way on', () => {
      const node = after({ outputs: { next: null } });
      expect(workflowIssues(flow(node))).toEqual([
        {
          nodeId: 'd',
          port: null,
          code: 'misplaced',
          message:
            'Decision: add this step again where you want it: it was set up for the other side',
        },
        {
          nodeId: 'd',
          port: 'next',
          code: 'dangling_output',
          message: 'Decision: add a step after it',
        },
      ]);
      expect(codes(flow({ ...node, outputs: { next: 'm' } }, model))).toEqual(['d/null/misplaced']);
    });
  });

  describe('after the model', () => {
    it('finds nothing wrong with a complete step, and nothing has to follow it', () => {
      expect(after().outputs).toEqual({ next: null });
      expect(workflowIssues(flow(first, after()))).toEqual([]);
      const then = after({ outputs: { next: 'e' } });
      expect(workflowIssues(flow(first, then, { ...after(), id: 'e' }))).toEqual([]);
    });

    it('asks a new step for its decision model and its question', () => {
      expect(codes(flow(first, createDecisionNode('d', 'response')))).toEqual([
        'd/null/missing_decision',
        'd/null/missing_question',
      ]);
    });

    it.each([[{ message: '' }], [{ reviewMessage: '' }], [{ message: '', reviewMessage: '' }]])(
      'needs both answers it can send in place of the answer of the model: %j',
      (over) => {
        expect(workflowIssues(flow(first, after(over)))).toEqual([
          {
            nodeId: 'd',
            port: null,
            code: 'missing_message',
            message: 'Decision: write the answers sent when the answer is stopped or held',
          },
        ]);
      },
    );

    it('can only ask a yes or no question', () => {
      const choice = after({ kind: 'choice', choices: options('billing', 'support') });
      expect(workflowIssues(flow(first, choice))).toEqual([
        {
          nodeId: 'd',
          port: null,
          code: 'unsupported_action',
          message: 'Decision: after the model, a decision is a yes or no question',
        },
      ]);
      expect(codes(flow(first, { ...choice, choices: [] }))).toEqual([
        'd/null/missing_choices',
        'd/null/unsupported_action',
      ]);
    });

    it('reports a step set up for the request, once, with the answers it lacks', () => {
      const moved = before({ outputs: { yes: null, unsure: null, no: null } });
      expect(codes(flow(first, moved))).toEqual(['d/null/misplaced', 'd/null/missing_message']);
      const choice = { ...moved, kind: 'choice' as const, choices: options('a', 'b') };
      expect(messages(flow(first, { ...choice, message: 'No.', reviewMessage: 'Wait.' }))).toEqual([
        'Decision: add this step again where you want it: it was set up for the other side',
      ]);
    });
  });

  describe('on both sides of the model', () => {
    const split = {
      ...createConditionNode('c'),
      rules: [{ ...createConditionRule('b1'), key: 'x-team', value: 'a' }],
      outputs: { b1: 'm', else: 'd' },
    };

    it('is misplaced, whichever side it was set up for', () => {
      expect(workflowIssues(flow(split, first, after()))).toEqual([
        {
          nodeId: 'd',
          port: null,
          code: 'misplaced',
          message: 'Decision: place this step before the model or after it, not on both paths',
        },
      ]);
      const request = before({ message: 'No.', reviewMessage: 'Wait.' });
      expect(
        messages(flow(split, first, { ...request, outputs: { yes: 'b' } }, blockNode)),
      ).toEqual([
        'Decision: add this step again where you want it: it was set up for the other side',
        'Decision: place this step before the model or after it, not on both paths',
        'Block: this step works on the request, place it before the model',
      ]);
    });
  });
});
