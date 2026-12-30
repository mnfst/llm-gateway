import { getMetadataArgsStorage } from 'typeorm';
import { Agent } from './agent.entity';
import { AgentWorkflow } from './agent-workflow.entity';
import { GuardrailConnection } from './guardrail-connection.entity';
import { Tenant } from './tenant.entity';
import { WorkflowRun } from './workflow-run.entity';

// The foreign keys of migration 1804400000000, as the entities declare them.
describe('owners of the workflow tables', () => {
  it.each([
    ['AgentWorkflow', AgentWorkflow, 'agent', 'agent_id', Agent],
    ['WorkflowRun', WorkflowRun, 'agent', 'agent_id', Agent],
    ['GuardrailConnection', GuardrailConnection, 'tenant', 'tenant_id', Tenant],
  ])('%s is deleted with its %s', (_, target, property, column, owner) => {
    const storage = getMetadataArgsStorage();
    const relation = storage.relations.find(
      (r) => r.target === target && r.propertyName === property,
    );
    expect(relation).toBeDefined();
    expect(relation!.relationType).toBe('many-to-one');
    expect((relation!.type as () => unknown)()).toBe(owner);
    expect(relation!.options.onDelete).toBe('CASCADE');
    const join = storage.joinColumns.find(
      (j) => j.target === target && j.propertyName === property,
    );
    expect(join?.name).toBe(column);
  });

  it('indexes the runs by key and age, by request, and by age alone', () => {
    const indexes = getMetadataArgsStorage()
      .indices.filter((index) => index.target === WorkflowRun)
      .map((index) => [index.name, index.columns]);
    expect(indexes).toEqual(
      expect.arrayContaining([
        ['IDX_workflow_runs_agent_created_at', ['agent_id', 'created_at']],
        ['IDX_workflow_runs_request', ['request_id']],
        ['IDX_workflow_runs_created_at', ['created_at']],
      ]),
    );
    expect(indexes).toHaveLength(3);
  });

  it('defaults the settings of a connection to an empty object', () => {
    const column = getMetadataArgsStorage().columns.find(
      (c) => c.target === GuardrailConnection && c.propertyName === 'settings',
    );
    expect((column!.options.default as () => unknown)()).toBe("'{}'");
  });
});
