import { Injectable, Logger } from '@nestjs/common';
import type { IncomingHttpHeaders } from 'http';
import {
  DEFAULT_RESPONSE_MODE,
  restoreText,
  type ModelRoute,
  type WorkflowDefinition,
  type WorkflowTestResult,
} from 'manifest-shared';
import { trackPendingWork } from '../../common/utils/pending-work';
import type { ResolveResponse } from '../dto/resolve-response';
import { WorkflowService } from '../workflow/workflow.service';
import { WorkflowRunService } from '../workflow/workflow-run.service';
import { WorkflowReviewService, type HeldAnswer } from '../workflow/workflow-review.service';
import { DecisionService } from '../../guardrails/decisions/decision.service';
import { GuardrailCheckService } from '../../guardrails/guardrail-check.service';
import { checkAnswer, completeWorkflow } from '../workflow/workflow-answer-steps';
import { failedWorkflow, runWorkflow, type WorkflowWalk } from '../workflow/workflow-engine';
import { addMaskNotice } from '../workflow/workflow-mask-notice';
import { WorkflowRequestTexts } from '../workflow/workflow-request-texts';
import { workflowHeaders, workflowMetadata } from '../workflow/workflow-request';
import type { ProxyApiMode } from './proxy-types';
import { decisionAsk, guardrailCheck } from './workflow-connected';

export interface WorkflowRequestArgs {
  agentId: string;
  tenantId: string;
  /** Body the caller sent, and the view of it routing reads. */
  body: Record<string, unknown>;
  routingBody?: Record<string, unknown>;
  apiMode: ProxyApiMode;
  headers?: IncomingHttpHeaders;
  /** Tags of the key, for the conditions that read one. */
  tags?: Record<string, string>;
  requestId?: string;
  signal?: AbortSignal;
}

/** Routing decided by a workflow, in the shape the proxy already forwards. */
export type WorkflowResolvedRouting = ResolveResponse & {
  route: ModelRoute;
  explicit_model_override: true;
};

/** One request going through a key's workflow: decided before the model, finished after it. */
export interface WorkflowExecution {
  walk: WorkflowWalk;
  /** What to send on: the caller's bodies, or copies the steps changed. */
  body: Record<string, unknown>;
  routingBody: Record<string, unknown>;
  /** The model a step chose; null when the model step follows the key's routing. */
  resolved: WorkflowResolvedRouting | null;
  tenantId: string;
  agentId: string;
  requestId?: string;
  finished: boolean;
  /**
   * Set while an answer is held for the steps placed after the model: settles
   * once the caller has the answer, or the message that replaces it.
   */
  answered?: Promise<void>;
  /** The answer is Manifest's own message (no provider key, a limit…): nothing of a model to check. */
  ownAnswer?: boolean;
}

/** Runs a key's workflow for the proxy: the steps before the model, then the ones on its answer. */
@Injectable()
export class WorkflowRuntimeService {
  private readonly logger = new Logger(WorkflowRuntimeService.name);

  constructor(
    private readonly workflows: WorkflowService,
    private readonly runs: WorkflowRunService,
    private readonly guardrails: GuardrailCheckService,
    private readonly decisions: DecisionService,
    private readonly reviews: WorkflowReviewService,
  ) {}

  /**
   * The steps before the model, for one proxy request. Null when the key has
   * no workflow switched on: the request is served as it always was.
   */
  async begin(args: WorkflowRequestArgs): Promise<WorkflowExecution | null> {
    const active = await this.workflows.getActive(args.agentId);
    if (!active) return null;
    if ('problem' in active) return this.stopped(args, active.problem);
    const { walk, texts } = await this.walk(active.definition, args);
    const route = walk.result.route;
    const body = texts.body();
    if (texts.changed() && walk.vault.byPlaceholder.size > 0) {
      addMaskNotice(body, args.apiMode, walk.after.length > 0);
    }
    return {
      walk,
      body,
      routingBody: texts.routingBody(),
      resolved: route ? this.toResolved(route) : null,
      tenantId: args.tenantId,
      agentId: args.agentId,
      requestId: args.requestId,
      finished: false,
    };
  }

  /**
   * Runs the guardrails and decisions placed after the model on its answer.
   * Returns the message to send instead when one of them stops it or holds it
   * for a review, null otherwise.
   */
  checkAnswer(
    execution: WorkflowExecution,
    text: string,
    signal?: AbortSignal,
  ): Promise<string | null> {
    return checkAnswer(execution.walk, text, this.connected(execution.tenantId, signal));
  }

  /**
   * Keeps the answer a step held for a person, under the id the caller was
   * given. False when it could not be kept: the answer is then only stopped.
   */
  async keepForReview(
    execution: WorkflowExecution,
    id: string,
    apiMode: ProxyApiMode,
    answer: HeldAnswer,
  ): Promise<boolean> {
    const nodeId = execution.walk.result.blocked?.nodeId;
    if (!nodeId) return false;
    const kept = await this.reviews.keep({
      id,
      tenantId: execution.tenantId,
      agentId: execution.agentId,
      requestId: execution.requestId,
      nodeId,
      apiMode,
      answer,
    });
    if (kept) execution.walk.result.reviewId = id;
    return kept;
  }

  /** The calls to the services the account connected, dropped when the caller is gone. */
  private connected(tenantId: string, signal?: AbortSignal) {
    return {
      check: guardrailCheck(this.guardrails, tenantId, signal),
      decide: decisionAsk(this.decisions, tenantId, signal),
    };
  }

  /** The run of a workflow that is switched on but cannot run: nothing is sent. */
  private stopped(args: WorkflowRequestArgs, problem: string): WorkflowExecution {
    this.logger.warn(`Workflow of agent=${args.agentId} cannot run: ${problem}`);
    return {
      walk: failedWorkflow(problem),
      body: args.body,
      routingBody: args.routingBody ?? args.body,
      resolved: null,
      tenantId: args.tenantId,
      agentId: args.agentId,
      requestId: args.requestId,
      finished: false,
    };
  }

  /**
   * Closes a run once the answer is out (or the request ended any other way):
   * adds the steps that ran on the answer, and records the path. Safe to call twice.
   */
  finish(execution: WorkflowExecution, restored: number): void {
    if (execution.finished) return;
    execution.finished = true;
    completeWorkflow(execution.walk, restored);
    const { tenantId, agentId, requestId, walk } = execution;
    // The response is over: the write is tracked so a shutdown waits for it.
    void trackPendingWork(this.runs.record(tenantId, agentId, requestId, walk.result));
  }

  /**
   * A test from the dashboard: the steps before the model run for real on one
   * message, the model is not called. Shows the message as the model would
   * get it, and what the Restore step makes of an answer that repeats it.
   */
  async test(
    definition: WorkflowDefinition,
    context: Pick<WorkflowRequestArgs, 'agentId' | 'tenantId' | 'tags'>,
    message: string,
    extra: { metadata: Record<string, string>; headers: Record<string, string> },
  ): Promise<WorkflowTestResult> {
    const body = { messages: [{ role: 'user', content: message }], metadata: extra.metadata };
    const { walk, texts } = await this.walk(definition, {
      ...context,
      body,
      apiMode: 'chat_completions',
      headers: extra.headers,
    });
    const sent = texts.read()[0]?.text ?? message;
    const restores = walk.after.some((node) => node.type === 'restore');
    const restored = restores ? restoreText(sent, walk.vault) : null;
    completeWorkflow(walk, restored?.count ?? 0);
    const preview =
      walk.result.outcome === 'model' ? { sent, restored: restored?.text ?? null } : null;
    return { ...walk.result, preview };
  }

  private async walk(definition: WorkflowDefinition, args: WorkflowRequestArgs) {
    const texts = new WorkflowRequestTexts(args.body, args.routingBody, args.apiMode);
    const headers = workflowHeaders(args.headers);
    const input = {
      metadata: workflowMetadata(args.routingBody ?? args.body, headers),
      headers,
      tags: args.tags ?? {},
      texts,
    };
    const walk = await runWorkflow(definition, input, this.connected(args.tenantId, args.signal));
    if (walk.result.error) {
      this.logger.warn(`Workflow of agent=${args.agentId} failed: ${walk.result.error}`);
    }
    return { walk, texts };
  }

  private toResolved(route: ModelRoute): WorkflowResolvedRouting {
    return {
      tier: 'default',
      route,
      fallback_routes: null,
      response_mode: DEFAULT_RESPONSE_MODE,
      confidence: 1,
      score: 0,
      reason: 'default',
      // Same handling as a model named in the request: no fallback chain and
      // no saved parameter overrides, so the canvas is the whole configuration.
      explicit_model_override: true,
    };
  }
}
