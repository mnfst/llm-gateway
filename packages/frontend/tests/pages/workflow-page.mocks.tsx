import { createSignal, onCleanup, type JSX } from 'solid-js';
import { vi } from 'vitest';
import {
  createInferenceNode,
  createMaskingWorkflow,
  type ModelRoute,
  type WorkflowDefinition,
  type WorkflowIssue,
  type WorkflowNode,
  type WorkflowWarning,
} from 'manifest-shared';

type Props = Record<string, any>;

/** What the page gives each of its parts right now, by the name of the part. */
export const parts: Record<string, Props> = {};

/** A part of the page reduced to a box: a test reads its props, and calls its actions, in `parts`. */
export function part(name: string) {
  const Part = (props: Props): JSX.Element => {
    parts[name] = props;
    onCleanup(() => delete parts[name]);
    return <div data-testid={name}>{props.children}</div>;
  };
  return { default: Part };
}

/** The router of the page: the key named in the address, and where the page sends the user. */
export const navigate = vi.fn();
const [keyInAddress, setKeyInAddress] = createSignal('my%20key');
/** Shows another key in the address, as the key switcher does. */
export const openKey = setKeyInAddress;
export const routerMock = () => ({
  useParams: () => ({
    get agentName() {
      return keyInAddress();
    },
  }),
  useNavigate: () => navigate,
  useBeforeLeave: vi.fn(),
  A: (props: { href: string; children: JSX.Element }) => <a href={props.href}>{props.children}</a>,
});

/** What the key can route to, as the API answers it. */
export const api = { models: vi.fn(), providers: vi.fn(), custom: vi.fn() };
export const apiMock = () => ({
  getAvailableModels: (name: string) => api.models(name),
  getProviders: (name: string) => api.providers(name),
  getCustomProviders: (name: string) => api.custom(name),
});

export const models = [{ model_name: 'gpt-x' }, { model_name: 'gpt-y' }];
export const customProviders = [{ id: 'c1' }];
export const issue = (nodeId: string, code: WorkflowIssue['code']): WorkflowIssue => ({
  nodeId,
  port: null,
  code,
  message: code,
});
export const route: ModelRoute = { provider: 'anthropic', authType: 'api_key', model: 'claude-x' };

/** Request, a Guardrail step, a model of its own, Restore. */
export const definition = (): WorkflowDefinition => {
  const template = createMaskingWorkflow();
  const nodes = template.nodes.map((node) =>
    node.type === 'inference'
      ? { ...createInferenceNode('model', route), outputs: node.outputs }
      : node,
  );
  return { ...template, nodes };
};

/** The editor of the page, with the state a test sets and the actions it watches. */
export function fakeEditor() {
  const [draft, setDraft] = createSignal<WorkflowDefinition | null>(definition());
  const [selectedId, select] = createSignal<string | null>(null);
  const [testResult, setTestResult] = createSignal<{ steps: unknown[] } | null>(null);
  const [busy, setBusy] = createSignal<'save' | 'test' | null>(null);
  const [issues, setIssues] = createSignal<WorkflowIssue[]>([]);
  const [warnings, setWarnings] = createSignal<WorkflowWarning[]>([]);
  const [undoNotice, setUndoNotice] = createSignal<{ message: string } | null>(null);
  return {
    agentName: (() => '') as () => string,
    state: { error: undefined as unknown },
    saved: (): { saved: boolean; problem?: string } | undefined => ({ saved: true }),
    loading: () => false,
    connections: () => [{ id: 'c1' }],
    runList: (): { id: string }[] => [{ id: 'run-1' }],
    runsLoading: () => false,
    runsError: (): unknown => undefined,
    draft,
    setDraft,
    busy,
    setBusy,
    selectedId,
    selectedNode: (): WorkflowNode | undefined =>
      draft()?.nodes.find((node) => node.id === selectedId()),
    selectedRun: (): { id: string } | null => ({ id: 'run-1' }),
    testResult,
    setTestResult,
    issues,
    setIssues,
    warnings,
    setWarnings,
    undoNotice,
    setUndoNotice,
    layout: () => (draft() ? { nodes: [] } : null),
    highlight: () => ['request'],
    shownResult: testResult,
    enabled: () => true,
    dirty: () => true,
    select: vi.fn(select),
    refetch: vi.fn(),
    refetchRuns: vi.fn(),
    change: vi.fn(),
    swap: vi.fn(),
    remove: vi.fn(),
    add: vi.fn(),
    connect: vi.fn(),
    disconnect: vi.fn(),
    clearRun: vi.fn(),
    test: vi.fn(),
    showRun: vi.fn(),
    save: vi.fn(),
    saveAndEnable: vi.fn(),
    discard: vi.fn(),
    toggle: vi.fn(),
    applyTemplate: vi.fn(),
    undo: vi.fn(),
    dismissUndo: vi.fn(),
  };
}

/** The editor the page gets; `reset()` gives the next test a new one. */
export const page = { editor: fakeEditor() };
export const reset = () => {
  page.editor = fakeEditor();
  setKeyInAddress('my%20key');
};

export const editorMock = () => ({
  createWorkflowEditor: (agentName: () => string) => {
    page.editor.agentName = agentName;
    return page.editor;
  },
});

/** The signal the gateway raises on a new request, and the way to raise it. */
const [messagePing, setMessagePing] = createSignal(0);
export const raisePing = () => setMessagePing((count) => count + 1);
export const sseMock = () => ({ messagePing });
