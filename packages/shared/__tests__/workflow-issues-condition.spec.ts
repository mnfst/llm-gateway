import type {
  WorkflowConditionNode,
  WorkflowConditionRule,
  WorkflowDefinition,
  WorkflowNode,
} from '../src/workflow';
import { workflowIssues } from '../src/workflow-issues';
import {
  createConditionNode,
  createConditionRule,
  createInferenceNode,
  startNode,
  workflow,
} from '../src/workflow-templates';
import { createTierWorkflow } from '../src/workflow-tiers';

const flow = (...nodes: WorkflowNode[]): WorkflowDefinition =>
  workflow([startNode(nodes[0].id), ...nodes]);
const codes = (definition: WorkflowDefinition) =>
  workflowIssues(definition).map(({ nodeId, port, code }) => `${nodeId}/${port}/${code}`);
const messages = (definition: WorkflowDefinition) =>
  workflowIssues(definition).map((issue) => issue.message);
const model = createInferenceNode('m');
const rule = (id: string, over: Partial<WorkflowConditionRule> = {}): WorkflowConditionRule => ({
  ...createConditionRule(id),
  key: 'x-team',
  value: 'a',
  ...over,
});
/** An If step with these rules, every branch of which leads to the model. */
const step = (
  rules: WorkflowConditionRule[],
  over: Partial<WorkflowConditionNode> = {},
): WorkflowConditionNode => ({
  ...createConditionNode('c'),
  rules,
  outputs: Object.fromEntries([...rules.map((r) => r.id), 'else'].map((port) => [port, 'm'])),
  ...over,
});

describe('workflowIssues: If step', () => {
  it('has nothing to say about a complete step', () => {
    expect(workflowIssues(flow(step([rule('b1'), rule('b2', { value: 'b' })]), model))).toEqual([]);
  });

  it('asks a step that was just added for what its branch checks and where it leads', () => {
    expect(workflowIssues(flow(createConditionNode('c')))).toEqual([
      {
        nodeId: 'c',
        port: null,
        code: 'missing_key',
        message: 'If: choose which header to check',
      },
      {
        nodeId: 'c',
        port: null,
        code: 'missing_value',
        message: 'If: enter the value to compare with',
      },
      {
        nodeId: 'c',
        port: 'b1',
        code: 'dangling_output',
        message: 'If: connect the "b1" branch',
      },
      {
        nodeId: 'c',
        port: 'else',
        code: 'dangling_output',
        message: 'If: connect the "otherwise" branch',
      },
    ]);
  });

  it('asks a step without a rule for a branch: it would decide nothing', () => {
    expect(workflowIssues(flow(step([]), model))).toEqual([
      { nodeId: 'c', port: null, code: 'missing_key', message: 'If: add a branch' },
    ]);
    // Its only branch is "otherwise", so it is named like the single way on of any step.
    const open = step([], { label: 'Route', outputs: { else: null } });
    expect(messages(flow(open))).toEqual(['Route: add a branch', 'Route: add a step after it']);
  });

  describe('a rule', () => {
    it('needs the name of what it reads, said with its source', () => {
      const sources = ['header', 'metadata', 'tag'] as const;
      for (const source of sources) {
        expect(workflowIssues(flow(step([rule('b1', { source, key: '' })]), model))).toEqual([
          {
            nodeId: 'c',
            port: null,
            code: 'missing_key',
            message: `If: choose which ${source} to check`,
          },
        ]);
      }
    });

    it.each(['equals', 'contains'] as const)(
      'needs a value to compare with when it %s',
      (operator) => {
        expect(workflowIssues(flow(step([rule('b1', { operator, value: '' })]), model))).toEqual([
          {
            nodeId: 'c',
            port: null,
            code: 'missing_value',
            message: 'If: enter the value to compare with',
          },
        ]);
      },
    );

    it('needs no value when it only asks whether something is there', () => {
      const exists = rule('b1', { operator: 'exists', value: '' });
      expect(codes(flow(step([exists]), model))).toEqual([]);
      // It still needs to know what to look for.
      expect(codes(flow(step([{ ...exists, key: '' }]), model))).toEqual(['c/null/missing_key']);
    });
  });

  describe('several rules', () => {
    it('reports each rule that is not finished, in their order', () => {
      const rules = [
        rule('b1', { key: '' }),
        rule('b2'),
        rule('b3', { value: '' }),
        rule('b4', { source: 'tag', key: '', value: '' }),
      ];
      expect(codes(flow(step(rules), model))).toEqual([
        'c/null/missing_key',
        'c/null/missing_value',
        'c/null/missing_key',
        'c/null/missing_value',
      ]);
    });

    it('says which branch it is about by the name of the branch', () => {
      const rules = [
        rule('b1', { label: 'Team A', key: '' }),
        rule('b2', { label: 'Team B', value: '' }),
        rule('b3', { key: '', value: '' }),
      ];
      expect(messages(flow(step(rules, { label: 'Route' }), model))).toEqual([
        'Route: branch "Team A": choose which header to check',
        'Route: branch "Team B": enter the value to compare with',
        'Route: choose which header to check',
        'Route: enter the value to compare with',
      ]);
    });
  });

  describe('branches that lead nowhere', () => {
    it('names a branch by its name, by its id without one, and the last one "otherwise"', () => {
      const rules = [rule('b1', { label: 'Team A' }), rule('b2')];
      const open = step(rules, { outputs: { b1: null, b2: null, else: null } });
      expect(workflowIssues(flow(open))).toEqual([
        {
          nodeId: 'c',
          port: 'b1',
          code: 'dangling_output',
          message: 'If: connect the "Team A" branch',
        },
        {
          nodeId: 'c',
          port: 'b2',
          code: 'dangling_output',
          message: 'If: connect the "b2" branch',
        },
        {
          nodeId: 'c',
          port: 'else',
          code: 'dangling_output',
          message: 'If: connect the "otherwise" branch',
        },
      ]);
    });

    it('reports only the branches that are open', () => {
      const rules = [rule('b1'), rule('b2'), rule('b3')];
      const some = step(rules, { outputs: { b1: 'm', b2: null, b3: '', else: 'm' } });
      expect(codes(flow(some, model))).toEqual(['c/b2/dangling_output', 'c/b3/dangling_output']);
      const noElse = step(rules, { outputs: { b1: 'm', b2: 'm', b3: 'm' } });
      expect(codes(flow(noElse, model))).toEqual(['c/else/dangling_output']);
    });

    it('does not ask for a target left from a rule the step no longer has', () => {
      const node = step([rule('b1')], { outputs: { b1: 'm', gone: null, else: 'm' } });
      expect(codes(flow(node, model))).toEqual([]);
    });
  });

  it('has nothing to say about the workflow worked out from the custom tiers of a key', () => {
    const tiers = ['a', 'b', 'c'].map((id) => ({
      id,
      name: `Tier ${id}`,
      header_key: 'x-manifest-tier',
      header_value: id,
    }));
    expect(workflowIssues(createTierWorkflow(tiers))).toEqual([]);
    expect(workflowIssues(createTierWorkflow([]))).toEqual([]);
  });
});
