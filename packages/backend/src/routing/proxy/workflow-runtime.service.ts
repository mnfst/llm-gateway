import { Injectable, Logger } from '@nestjs/common';
import type { IncomingHttpHeaders } from 'http';
import {
  DEFAULT_RESPONSE_MODE,
  restoreText,
  type ModelRoute,
  type WorkflowDefinition,
  type WorkflowTestResult,
} from 'manifest-shared';
import type { ResolveResponse } from '../dto/resolve-response';
import { WorkflowService } from '../workflow/workflow.service';
import { WorkflowRunService } from '../workflow/workflow-run.service';
import { GuardrailCheckService } from '../../guardrails/guardrail-check.service';
import { GuardrailCheckError } from '../../guardrails/guardrail-check.types';
import { checkAnswer, completeWorkflow } from '../workflow/workflow-answer-steps';
import { failedWorkflow, runWorkflow, type WorkflowWalk } from '../workflow/workflow-engine';
import { addMaskNotice } from '../workflow/workflow-mask-notice';
import { WorkflowRequestTexts } from '../workflow/workflow-body-text';
import { workflowHeaders, workflowMetadata } from '../workflow/workflow-request';
import {
  buildClassifierRequest,
  buildPlainClassifierRequest,
  scoreFromChatCompletion,
} from '../workflow/workflow-classifier';
import type {
  RoutedClassifierNode,
  StepUsage,
  WorkflowClassification,
  WorkflowGuardrailCheck,
} from '../workflow/workflow-steps';
import type { ProxyApiMode } from './proxy-types';
import { sumUsage, WorkflowDetector } from './workflow-detector';
import {
  WorkflowModelCaller,
  WorkflowModelError,
  type ModelCallContext,
} from './workflow-model-caller';

/**
 * Classifier models that answer in one token with log-probabilities, which
 * gives a score from 0 to 1. Any other model is asked in plain words: a
 * one-token request makes a general chat model slow, or leaves it mute.
 */
const SCORING_CLASSIFIERS = /shieldstral/i;
/** A model that does not take the classifier request (log-probabilities, one token) answers these. */
const UNSUPPORTED_REQUEST_STATUSES = new Set([400, 404, 422]);

export interface WorkflowRequestArgs {
  agentId: string;
  tenantId: string;
  /** Body the caller sent, and the view of it routing reads. */
  body: Record<string, unknown>;
  routingBody?: Record<string, unknown>;
  apiMode: ProxyApiMode;
  headers?: IncomingHttpHeaders;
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
}

/**
 * Runs a key's workflow for the proxy. Lives in the proxy module because the
 * steps that ask a model (AI check, detection) call a provider through the
 * regular forwarding path.
 */
@Injectable()
export class WorkflowRuntimeService {
  private readonly logger = new Logger(WorkflowRuntimeService.name);
  private readonly detector: WorkflowDetector;

  constructor(
    private readonly workflows: WorkflowService,
    private readonly runs: WorkflowRunService,
    private readonly models: WorkflowModelCaller,
    private readonly guardrails: GuardrailCheckService,
  ) {
    this.detector = new WorkflowDetector(models);
  }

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
   * Runs the guardrails placed after the model on its answer. Returns the
   * message to send instead when one of them stops it, null otherwise.
   */
  checkAnswer(execution: WorkflowExecution, text: string): Promise<string | null> {
    return checkAnswer(execution.walk, text, this.guardrailCheck(execution.tenantId));
  }

  /** Calls a guardrail of the account. A failure comes back as a short reason. */
  private guardrailCheck(tenantId: string): WorkflowGuardrailCheck {
    return async (ref, question) => {
      const signal = AbortSignal.timeout(ref.timeoutMs);
      try {
        return await this.guardrails.check(tenantId, ref.id, question, signal);
      } catch (error) {
        throw new Error(error instanceof GuardrailCheckError ? error.reason : 'error');
      }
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
    void this.runs.record(
      execution.tenantId,
      execution.agentId,
      execution.requestId,
      execution.walk.result,
    );
  }

  /**
   * A test from the dashboard: the steps before the model run for real on one
   * message, the model is not called. Shows the message as the model would
   * get it, and what the Restore step makes of an answer that repeats it.
   */
  async test(
    definition: WorkflowDefinition,
    context: ModelCallContext,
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
    const context: ModelCallContext = {
      agentId: args.agentId,
      tenantId: args.tenantId,
      signal: args.signal,
    };
    const input = {
      metadata: workflowMetadata(args.routingBody ?? args.body, headers),
      headers,
      texts,
    };
    const walk = await runWorkflow(definition, input, {
      classify: (node, message) => this.classify(node, message, context),
      detect: (node, list) => this.detector.detect(node, list, context),
      check: this.guardrailCheck(args.tenantId),
    });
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

  /** One call per question, in parallel; the step goes by the highest score. */
  private async classify(
    node: RoutedClassifierNode,
    message: string,
    context: ModelCallContext,
  ): Promise<WorkflowClassification> {
    const answers = await Promise.all(
      node.questions.map((question) => this.ask(node, question, message, context)),
    );
    const scores = answers.map((answer) => answer.score);
    return { score: Math.max(...scores), scores, usage: sumUsage(answers.map((a) => a.usage)) };
  }

  private async ask(
    node: RoutedClassifierNode,
    question: string,
    message: string,
    context: ModelCallContext,
  ): Promise<{ score: number; usage: StepUsage }> {
    const { route, instruction } = node;
    const model = this.models.modelId(route);
    if (SCORING_CLASSIFIERS.test(route.model)) {
      try {
        const request = buildClassifierRequest(model, instruction, question, message);
        const answer = await this.models.call(route, request, context);
        return { score: scoreFromChatCompletion(answer.json), usage: answer.usage };
      } catch (error) {
        const refused =
          error instanceof WorkflowModelError && UNSUPPORTED_REQUEST_STATUSES.has(error.status);
        if (!refused && !(error instanceof Error && error.message === 'unreadable')) throw error;
      }
    }
    // A general chat model: ask in plain words, read yes or no from its text.
    const plain = buildPlainClassifierRequest(model, instruction, question, message);
    const answer = await this.models.call(route, plain, context);
    return { score: scoreFromChatCompletion(answer.json), usage: answer.usage };
  }
}
