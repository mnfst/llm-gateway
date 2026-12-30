import { Injectable } from '@nestjs/common';
import { GuardrailCheckService } from '../guardrails/guardrail-check.service';
import { GuardrailsService } from '../guardrails/guardrails.service';
import { ServiceCallGate } from '../guardrails/service-call-gate';
import { WorkflowRuntimeService } from '../routing/proxy/workflow-runtime.service';
import { WorkflowReviewService } from '../routing/workflow/workflow-review.service';
import { WorkflowRunService } from '../routing/workflow/workflow-run.service';
import { WorkflowService } from '../routing/workflow/workflow.service';
import type { WorkflowToolDeps } from './tool-deps';

/**
 * The services behind the workflow, guardrail and decision model tools, injected
 * as one provider so the MCP controller takes one more dependency, not seven.
 */
@Injectable()
export class McpWorkflowServices {
  constructor(
    private readonly workflow: WorkflowService,
    private readonly workflowRuns: WorkflowRunService,
    private readonly workflowReviews: WorkflowReviewService,
    private readonly workflowRuntime: WorkflowRuntimeService,
    private readonly guardrails: GuardrailsService,
    private readonly guardrailChecks: GuardrailCheckService,
    private readonly serviceGate: ServiceCallGate,
  ) {}

  toolDeps(): WorkflowToolDeps {
    return {
      workflow: this.workflow,
      workflowRuns: this.workflowRuns,
      workflowReviews: this.workflowReviews,
      workflowRuntime: this.workflowRuntime,
      guardrails: this.guardrails,
      guardrailChecks: this.guardrailChecks,
      serviceGate: this.serviceGate,
    };
  }
}
