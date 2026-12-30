import { McpWorkflowServices } from './workflow-services';

describe('McpWorkflowServices', () => {
  it('hands each injected service to the tools under its own name', () => {
    const [
      workflow,
      workflowRuns,
      workflowReviews,
      workflowRuntime,
      guardrails,
      guardrailChecks,
      serviceGate,
    ] = [{ a: 0 }, { a: 1 }, { a: 2 }, { a: 3 }, { a: 4 }, { a: 5 }, { a: 6 }];
    const services = new (
      McpWorkflowServices as unknown as new (...args: unknown[]) => McpWorkflowServices
    )(
      workflow,
      workflowRuns,
      workflowReviews,
      workflowRuntime,
      guardrails,
      guardrailChecks,
      serviceGate,
    );
    const deps = services.toolDeps();
    expect(deps.workflow).toBe(workflow);
    expect(deps.workflowRuns).toBe(workflowRuns);
    expect(deps.workflowReviews).toBe(workflowReviews);
    expect(deps.workflowRuntime).toBe(workflowRuntime);
    expect(deps.guardrails).toBe(guardrails);
    expect(deps.guardrailChecks).toBe(guardrailChecks);
    expect(deps.serviceGate).toBe(serviceGate);
  });
});
