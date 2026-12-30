import {
  WORKFLOW_DECISION_UNSURE,
  createMaskVault,
  evaluateWorkflowCondition,
  findWorkflowNode,
  type MaskVault,
  type WorkflowClassifierNode,
  type WorkflowConditionNode,
  type WorkflowDefinition,
  type WorkflowInferenceNode,
  type WorkflowNode,
  type WorkflowPhase,
  type WorkflowRunResult,
  type WorkflowTraceDetail,
  type WorkflowTraceStep,
} from 'manifest-shared';
import { lastUserText } from './workflow-body-text';
import { runDecision } from './workflow-decision';
import { runGuard } from './workflow-guard';
import { answerContext, runConnectedGuard, type ConnectedGuardNode } from './workflow-guardrail';
import { WORKFLOW_MESSAGE_MAX_CHARS } from './workflow-request';
import {
  failureReason,
  usageDetail,
  withTimeout,
  type StepOutcome,
  type StepUsage,
  type WorkflowClassify,
  type WorkflowDeps,
  type WorkflowInput,
} from './workflow-steps';

/** A request walked up to its model: what was decided, and what is left for the answer. */
export interface WorkflowWalk {
  result: WorkflowRunResult;
  /** Values masked on the way in, to put back in the answer. */
  vault: MaskVault;
  /** Steps that run on the answer, in order. */
  after: WorkflowNode[];
  /** The last thing the user wrote, for the guardrails that read the answer. */
  userText?: string;
  /** What the guardrails placed after the model found, by step. */
  answerSteps?: Map<string, WorkflowTraceStep>;
}

function runCondition(node: WorkflowConditionNode, input: WorkflowInput): StepOutcome {
  const values = node.source === 'metadata' ? input.metadata : input.headers;
  // Own entries only: a key named `constructor` must not find the one every object has.
  const actual = Object.hasOwn(values, node.key) ? values[node.key] : undefined;
  const matched = evaluateWorkflowCondition(node, actual);
  return {
    output: matched ? 'true' : 'false',
    detail: { source: node.source, key: node.key, matched },
  };
}

async function runClassifier(
  node: WorkflowClassifierNode,
  input: WorkflowInput,
  classify: WorkflowClassify,
): Promise<StepOutcome> {
  const base = { threshold: node.threshold, model: node.route?.model ?? null };
  const message = lastUserText(input.texts.read()).slice(0, WORKFLOW_MESSAGE_MAX_CHARS);
  if (message === '') {
    return { output: 'no', detail: { ...base, score: null, verdict: 'no', skipped: 'no_message' } };
  }
  try {
    const route = node.route;
    if (!route) throw new Error('no_model');
    const answer = await withTimeout(classify({ ...node, route }, message), node.timeoutMs);
    const { score, scores, usage } = answer;
    if (typeof score !== 'number' || !Number.isFinite(score) || score < 0 || score > 1) {
      throw new Error('unreadable');
    }
    const verdict = score > node.threshold ? 'yes' : 'no';
    const detail: WorkflowTraceDetail = { ...base, score, verdict, ...usageDetail(usage) };
    if (scores) detail.scores = scores.map((s) => s.toFixed(3)).join(', ');
    return { output: verdict, detail, usage };
  } catch (error) {
    const detail = { ...base, score: null, verdict: node.onError, failed: failureReason(error) };
    return { output: node.onError, detail };
  }
}

const AFTER_MODEL_TYPES: ReadonlySet<string> = new Set(['restore', 'guard', 'decision']);

/** The steps behind a model step, in order: they run once the answer is there. */
function stepsAfter(definition: WorkflowDefinition, model: WorkflowInferenceNode): WorkflowNode[] {
  const after: WorkflowNode[] = [];
  let next = findWorkflowNode(definition, model.outputs.next);
  while (next && AFTER_MODEL_TYPES.has(next.type) && !after.includes(next)) {
    after.push(next);
    next = findWorkflowNode(definition, next.outputs.next);
  }
  return after;
}

function addUsage(total: WorkflowRunResult['usage'], usage: StepUsage | undefined): void {
  if (!usage) return;
  total.calls += usage.calls;
  total.inputTokens += usage.inputTokens;
  total.outputTokens += usage.outputTokens;
  total.costUsd =
    total.costUsd === null || usage.costUsd === null ? null : total.costUsd + usage.costUsd;
}

export function traceStep(
  node: WorkflowNode,
  phase: WorkflowPhase,
  outcome: Pick<StepOutcome, 'output' | 'detail'>,
  startedAt: number,
): WorkflowTraceStep {
  return {
    nodeId: node.id,
    type: node.type,
    label: node.label,
    phase,
    output: outcome.output,
    durationMs: Date.now() - startedAt,
    detail: outcome.detail,
  };
}

function emptyResult(): WorkflowRunResult {
  return {
    steps: [],
    outcome: 'error',
    inferenceNodeId: null,
    route: null,
    blocked: null,
    metadata: {},
    masked: 0,
    restored: 0,
    usage: { calls: 0, inputTokens: 0, outputTokens: 0, costUsd: 0 },
    durationMs: 0,
    error: null,
  };
}

/** One walk in progress: the trace so far and what the steps have gathered. */
class Walk {
  readonly startedAt = Date.now();
  readonly result = emptyResult();
  readonly vault = createMaskVault();
  private userText = '';
  /** True right after a Decision step that could not tell. */
  private unsure = false;
  after: WorkflowNode[] = [];

  constructor(
    private readonly definition: WorkflowDefinition,
    private readonly input: WorkflowInput,
    private readonly deps: WorkflowDeps,
  ) {}

  finish(partial: Partial<WorkflowRunResult>): WorkflowWalk {
    Object.assign(this.result, partial, { durationMs: Date.now() - this.startedAt });
    return { result: this.result, vault: this.vault, after: this.after, userText: this.userText };
  }

  private runStep(node: WorkflowNode): Promise<StepOutcome> | StepOutcome {
    if (node.type === 'condition') return runCondition(node, this.input);
    if (node.type === 'classifier') return runClassifier(node, this.input, this.deps.classify);
    if (node.type === 'guard') {
      return node.guardrail
        ? runConnectedGuard(node as ConnectedGuardNode, this.input, this.vault, this.deps.check)
        : runGuard(node, this.input, this.vault, this.deps.detect);
    }
    if (node.type === 'decision') return runDecision(node, this.input, this.deps.decide);
    if (node.type === 'block') return { output: null, blocked: node.message, detail: {} };
    return { output: 'next', detail: {} };
  }

  /** Runs one step. Returns the finished walk when the step ends it, else the next step. */
  async step(node: WorkflowNode): Promise<WorkflowWalk | WorkflowNode> {
    const startedAt = Date.now();
    if (node.type === 'inference') {
      const route = node.source === 'model' ? node.route : null;
      const detail = {
        source: node.source,
        provider: route?.provider ?? null,
        model: route?.model ?? null,
      };
      this.result.steps.push(traceStep(node, 'request', { output: 'next', detail }, startedAt));
      this.after = stepsAfter(this.definition, node);
      this.userText = answerContext(this.input);
      const metadata = { ...node.metadata };
      return this.finish({ outcome: 'model', inferenceNodeId: node.id, route, metadata });
    }
    if (node.type === 'restore') {
      return this.finish({ error: `"${node.label || node.id}" can only run after a model.` });
    }
    const outcome = await this.runStep(node);
    this.result.steps.push(traceStep(node, 'request', outcome, startedAt));
    addUsage(this.result.usage, outcome.usage);
    if (
      node.type === 'guard' &&
      node.action !== 'block' &&
      typeof outcome.detail.found === 'number'
    ) {
      this.result.masked += outcome.detail.found;
    }
    // A request stopped on the "unsure" branch of a decision waits for a person.
    const review = this.unsure && node.type === 'block';
    this.unsure = node.type === 'decision' && outcome.output === WORKFLOW_DECISION_UNSURE;
    if (outcome.blocked !== undefined) {
      return this.finish({
        outcome: review ? 'review' : 'blocked',
        blocked: { nodeId: node.id, message: outcome.blocked },
      });
    }
    const next = findWorkflowNode(this.definition, node.outputs[outcome.output ?? '']);
    if (next) return next;
    const name = node.label || node.id;
    return this.finish({ error: `The "${outcome.output}" branch of "${name}" is not connected.` });
  }
}

/**
 * The walk of a workflow that is switched on but cannot run (its saved steps
 * are unreadable or incomplete). The request stops there: a key whose owner
 * asked for a guardrail must not be served without it.
 */
export function failedWorkflow(error: string): WorkflowWalk {
  return { result: { ...emptyResult(), error }, vault: createMaskVault(), after: [] };
}

/**
 * Walks one path through the workflow, from the request step to the model
 * that will answer (or to the step that refuses the request). The only side
 * effects are the model calls in `deps` and the changes to `input.texts`.
 * Never throws; a walk that cannot finish reports `error`.
 */
export async function runWorkflow(
  definition: WorkflowDefinition,
  input: WorkflowInput,
  deps: WorkflowDeps,
): Promise<WorkflowWalk> {
  const walk = new Walk(definition, input, deps);
  let node: WorkflowNode | undefined;
  try {
    node = findWorkflowNode(definition, definition.start);
    if (!node) return walk.finish({ error: 'The workflow has no request step.' });
    for (let count = 0; count <= definition.nodes.length; count++) {
      const next = await walk.step(node);
      if ('result' in next) return next;
      node = next;
    }
  } catch (error) {
    const name = node ? `"${node.label || node.id}"` : 'The workflow';
    return walk.finish({ error: `${name} failed (${failureReason(error)}).` });
  }
  return walk.finish({ error: 'The workflow did not reach a model.' });
}
