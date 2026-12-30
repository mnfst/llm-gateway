import { workflowPassthroughPort, workflowPorts, workflowReach } from '../src/workflow';
import { workflowIssues } from '../src/workflow-issues';
import {
  WORKFLOW_TEMPLATES,
  WORKFLOW_TEMPLATE_IDS,
  createWorkflowFromTemplate,
  type WorkflowTemplateId,
} from '../src/workflow-template-list';
import { workflowTierIds } from '../src/workflow-tiers';
import { parseWorkflowDefinition } from '../src/workflow-validate';

const codes = (id: WorkflowTemplateId) =>
  workflowIssues(createWorkflowFromTemplate(id)).map(
    ({ nodeId, port, code }) => `${nodeId}/${port}/${code}`,
  );

describe('workflow template list', () => {
  it('describes every template once, in the order of the ids', () => {
    expect(new Set(WORKFLOW_TEMPLATE_IDS).size).toBe(WORKFLOW_TEMPLATE_IDS.length);
    expect(WORKFLOW_TEMPLATES.map((template) => template.id)).toEqual([...WORKFLOW_TEMPLATE_IDS]);
  });

  it('gives each one a distinct name and a description', () => {
    const names = WORKFLOW_TEMPLATES.map((template) => template.name);
    expect(new Set(names).size).toBe(names.length);
    for (const { name, description } of WORKFLOW_TEMPLATES) {
      expect(name).toMatch(/^\S.*\S$/);
      expect(description).toMatch(/^\S[^\n]*\.$/);
    }
  });

  it.each([
    ['masking', ['request', 'mask', 'model', 'restore']],
    ['policy', ['request', 'policy', 'model', 'answer-policy']],
    ['injection', ['request', 'injection', 'model']],
    ['decision', ['request', 'risk', 'blocked', 'review', 'model']],
    ['privacy', ['request', 'already-private', 'privacy-check', 'private', 'standard']],
  ] as const)('builds the steps of %s', (id, ids) => {
    expect(createWorkflowFromTemplate(id).nodes.map((node) => node.id)).toEqual(ids);
  });

  it('has a test for the steps of every template', () => {
    expect([...WORKFLOW_TEMPLATE_IDS].sort()).toEqual(
      ['decision', 'injection', 'masking', 'policy', 'privacy'].sort(),
    );
  });

  describe.each(WORKFLOW_TEMPLATE_IDS)('%s', (id) => {
    const definition = createWorkflowFromTemplate(id);

    it('is saved as it is: every step is reached and nothing is rewritten', () => {
      const stored: unknown = JSON.parse(JSON.stringify(definition));
      expect(parseWorkflowDefinition(stored)).toEqual({ ok: true, definition });
    });

    it('is a fresh copy each time', () => {
      const copy = createWorkflowFromTemplate(id);
      expect(copy).toEqual(definition);
      expect(copy).not.toBe(definition);
      copy.nodes[1].label = 'changed';
      copy.nodes[1].outputs.added = 'x';
      expect(createWorkflowFromTemplate(id)).toEqual(definition);
    });

    it('names no custom tier: its last model step uses the default route of the key', () => {
      const models = definition.nodes.filter((node) => node.type === 'inference');
      expect(models.length).toBeGreaterThan(0);
      for (const model of models) expect(model).toMatchObject({ tier: null });
      const [last] = models.slice(-1);
      expect(last).toMatchObject({ source: 'routing' });
      expect(workflowTierIds(definition)).toEqual([]);
    });

    it('gives every step its branches, and reaches a model by carrying on from the request', () => {
      for (const node of definition.nodes) {
        expect(Object.keys(node.outputs)).toEqual([...workflowPorts(node)]);
      }
      const byId = new Map(definition.nodes.map((node) => [node.id, node]));
      let node = byId.get(definition.start);
      while (node && node.type !== 'inference') {
        const port = workflowPassthroughPort(node);
        node = port === null ? undefined : byId.get(node.outputs[port] ?? '');
      }
      expect(node?.type).toBe('inference');
      expect(workflowReach(definition).before.size).toBeGreaterThan(1);
    });

    it('only misses what the account has to pick: a guardrail, a decision model, a route', () => {
      for (const issue of workflowIssues(definition)) {
        expect(issue.port).toBeNull();
        expect(['missing_guardrail', 'missing_decision', 'missing_model']).toContain(issue.code);
      }
    });
  });

  it('has no template that can be saved as it is: the gateway checks nothing by itself', () => {
    for (const id of WORKFLOW_TEMPLATE_IDS) expect(codes(id)).not.toEqual([]);
  });

  it('asks for the guardrail of the templates built on one', () => {
    expect(codes('masking')).toEqual(['mask/null/missing_guardrail']);
    expect(codes('policy')).toEqual([
      'policy/null/missing_guardrail',
      'answer-policy/null/missing_guardrail',
    ]);
    expect(codes('injection')).toEqual(['injection/null/missing_guardrail']);
  });

  it('asks for the decision model of the templates built on one', () => {
    expect(codes('decision')).toEqual(['risk/null/missing_decision']);
    expect(codes('privacy')).toEqual([
      'privacy-check/null/missing_decision',
      'private/null/missing_model',
    ]);
  });

  it("no longer has the templates built on the gateway's own checks", () => {
    expect(WORKFLOW_TEMPLATE_IDS).not.toContain('topic');
    expect(WORKFLOW_TEMPLATE_IDS).not.toContain('secrets');
    expect(WORKFLOW_TEMPLATES).toHaveLength(5);
  });
});
