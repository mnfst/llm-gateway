import { createSignal, onCleanup, type JSX } from 'solid-js';
import { vi } from 'vitest';
import {
  createInferenceNode,
  createMaskingWorkflow,
  type WorkflowDefinition,
  type WorkflowIssue,
  type WorkflowNode,
  type WorkflowWarning,
} from 'manifest-shared';
import { fakeRoutes } from '../components/workflow/workflow-routes.fake';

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

export const issue = (nodeId: string, code: WorkflowIssue['code']): WorkflowIssue => ({
  nodeId,
  port: null,
  code,
  message: code,
});

/** Request, a Guardrail step, a model on the default route, Restore. */
export const definition = (): WorkflowDefinition => {
  const template = createMaskingWorkflow();
  const nodes = template.nodes.map((node) =>
    node.type === 'inference' ? { ...createInferenceNode('model'), outputs: node.outputs } : node,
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
  const [saved, setSaved] = createSignal<
    { saved: boolean; problem?: string; definition: WorkflowDefinition } | undefined
  >({ saved: true, definition: definition() });
  const [error, setError] = createSignal<unknown>(undefined);
  return {
    agentName: (() => '') as () => string,
    options: undefined as { tierIds?: () => readonly string[] | undefined } | undefined,
    state: {
      get error() {
        return error();
      },
    },
    setError,
    saved,
    setSaved,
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
    dirty: () => true,
    select: vi.fn(select),
    refetch: vi.fn(),
    refetchRuns: vi.fn(),
    change: vi.fn(),
    remove: vi.fn(),
    add: vi.fn(),
    connect: vi.fn(),
    disconnect: vi.fn(),
    clearRun: vi.fn(),
    test: vi.fn(),
    showRun: vi.fn(),
    save: vi.fn(),
    reset: vi.fn(),
    discard: vi.fn(),
    undo: vi.fn(),
    dismissUndo: vi.fn(),
  };
}

/** The editor and the routes the page gets; `reset()` gives the next test new ones. */
export const page = { editor: fakeEditor(), routing: fakeRoutes() };
export const reset = () => {
  page.editor = fakeEditor();
  page.routing = fakeRoutes();
  setKeyInAddress('my%20key');
};

export const editorMock = () => ({
  createWorkflowEditor: (agentName: () => string, options: (typeof page.editor)['options']) => {
    page.editor.agentName = agentName;
    page.editor.options = options;
    return page.editor;
  },
});

/** The key the routes were asked for. */
export const routesOf = { agentName: (() => '') as () => string };
export const routesMock = () => ({
  createKeyRoutes: (agentName: () => string) => {
    routesOf.agentName = agentName;
    return page.routing.routes;
  },
});

/** The signal the gateway raises on a new request, and the way to raise it. */
const [messagePing, setMessagePing] = createSignal(0);
export const raisePing = () => setMessagePing((count) => count + 1);
export const sseMock = () => ({ messagePing });
