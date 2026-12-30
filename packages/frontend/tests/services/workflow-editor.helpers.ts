import { createRoot, createSignal } from 'solid-js';
import { expect, vi } from 'vitest';
import {
  createBlockNode,
  createConditionNode,
  createDefaultWorkflow,
  createInferenceNode,
  createMaskingWorkflow,
  startNode,
  workflow,
  type GuardrailConnection,
  type WorkflowDefinition,
  type WorkflowRunRecord,
  type WorkflowRunResult,
  type WorkflowState,
} from 'manifest-shared';
import { createWorkflowEditor } from '../../src/services/workflow-editor';
import { api } from './workflow-editor.mocks';

export { api, toast } from './workflow-editor.mocks';

export const LOADED = '2026-01-02T03:04:05.006Z';
export const state = (over: Partial<WorkflowState> = {}): WorkflowState => ({
  enabled: false,
  saved: true,
  definition: createDefaultWorkflow(),
  issues: [],
  updated_at: LOADED,
  ...over,
});

/** An If step that refuses one branch and sends the other to the model. */
export const gated = (): WorkflowDefinition =>
  workflow([
    startNode('gate'),
    { ...createConditionNode('gate'), outputs: { true: 'refuse', false: 'model' } },
    createBlockNode('refuse'),
    createInferenceNode('model', null),
  ]);

/** The masking template, whose Guardrail step has no guardrail yet: it cannot be switched on. */
export const unfinished = createMaskingWorkflow;

export const connection = (id: string): GuardrailConnection => ({
  id,
  provider: 'presidio',
  name: id,
  settings: {},
  has_api_key: true,
  created_at: '',
  updated_at: '',
});

export const result = (over: Partial<WorkflowRunResult> = {}): WorkflowRunResult =>
  ({
    steps: [{ nodeId: 'request', output: 'next' }],
    outcome: 'model',
    inferenceNodeId: 'model',
    route: null,
    blocked: null,
    metadata: {},
    masked: 0,
    restored: 0,
    ...over,
  }) as WorkflowRunResult;

export const run = (id: string): WorkflowRunRecord => ({
  id,
  created_at: LOADED,
  request_id: null,
  result: result(),
});

/** A promise a test settles when it wants to. */
export function pending<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

const disposers: Array<() => void> = [];
export const closeEditors = () => disposers.splice(0).forEach((dispose) => dispose());

/** The editor of a key, and the way to open another key on the same page. */
export function openEditor(key = 'demo') {
  const [name, openKey] = createSignal(key);
  const editor = createRoot((dispose) => {
    disposers.push(dispose);
    return createWorkflowEditor(name);
  });
  return { editor, openKey };
}

/** The editor of a key once its workflow is on the canvas. */
export async function loadedEditor(saved: WorkflowState = state(), key = 'demo') {
  api.get.mockResolvedValue(saved);
  const opened = openEditor(key);
  await vi.waitFor(() => expect(opened.editor.draft()).not.toBeNull());
  return opened;
}

export function resetApi() {
  vi.clearAllMocks();
  api.get.mockResolvedValue(state());
  api.runs.mockResolvedValue([]);
  api.guardrails.mockResolvedValue([]);
}
