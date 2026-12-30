import { Show, createSignal, type Component } from 'solid-js';
import { WORKFLOW_VERSION, workflowTierIds, type WorkflowNode } from 'manifest-shared';
import type { WorkflowEditor } from '../../services/workflow-editor.js';
import { followsUnsure, isAnswerStep, type PortRef } from '../../services/workflow-graph.js';
import { answerIsChecked } from '../../services/workflow-route-view.js';
import type { KeyRoutes } from '../../services/workflow-routes.js';
import type { RunNames } from '../../services/workflow-run-display.js';
import WorkflowCanvas from './WorkflowCanvas.js';
import WorkflowInspector from './WorkflowInspector.js';
import WorkflowTestPanel from './WorkflowTestPanel.js';
import WorkflowUndoBar from './WorkflowUndoBar.js';
import { IconPlay } from './icons.js';

interface Props {
  agentName: string;
  editor: WorkflowEditor;
  /** The routes of the key, and what changes them. */
  routes: KeyRoutes;
  /** What gives the run shown its names: the steps on the canvas and the routes. */
  names: RunNames;
  /** True while a dialog is open above the step drawer (the model picker, a request). */
  dialogOpen: boolean;
  /** An open branch whose menu must open on the canvas. */
  openBranch: PortRef | null;
}

/** Space the test button takes at the bottom of the canvas. */
const TEST_BUTTON_SPACE = 64;
/** What the open test box takes until it has said how tall it is. */
const TEST_BOX_SPACE = 176;
/** The gap between the test box and the bottom of the canvas, twice. */
const TEST_BOX_MARGIN = 28;

interface StepPanelProps extends Props {
  node: WorkflowNode;
  onWidth: (width: number) => void;
}

/**
 * The custom routes a route cannot be deleted for: the ones another step of
 * the canvas names, and the ones a saved step names (requests still reach them).
 */
function lockedTiers(editor: WorkflowEditor, stepId: string): Set<string> {
  const saved = editor.saved();
  const others = (editor.draft()?.nodes ?? []).filter((node) => node.id !== stepId);
  const stored = saved?.saved ? saved.definition.nodes : [];
  return new Set(
    workflowTierIds({ version: WORKFLOW_VERSION, start: '', nodes: [...others, ...stored] }),
  );
}

/** The settings of the selected step, wired to the editor. */
const StepPanel: Component<StepPanelProps> = (props) => {
  const draft = () => props.editor.draft();
  const id = () => props.node.id;
  return (
    <WorkflowInspector
      agentName={props.agentName}
      node={props.node}
      onAnswer={!!draft() && isAnswerStep(draft()!, id())}
      afterUnsure={!!draft() && followsUnsure(draft()!, id())}
      issues={props.editor.issues().filter((issue) => issue.nodeId === id())}
      warnings={props.editor.warnings().filter((warning) => warning.nodeId === id())}
      routes={props.routes}
      lockedTiers={lockedTiers(props.editor, id())}
      checked={!!draft() && answerIsChecked(draft()!, props.node)}
      dirty={props.editor.dirty()}
      saving={props.editor.busy() === 'save'}
      blocked={props.editor.issues().length > 0}
      suspended={props.dialogOpen}
      onChange={(patch, said) => props.editor.change(id(), patch, said)}
      onDelete={() => props.editor.remove(id())}
      onClose={() => props.editor.select(null)}
      onSave={() => void props.editor.save()}
      onWidth={props.onWidth}
    />
  );
};

interface TestProps extends Props {
  open: boolean;
  onOpen: (open: boolean) => void;
  onResize: (height: number) => void;
}

/** The test box, or the button that opens it. */
const TestArea: Component<TestProps> = (props) => (
  <Show
    when={props.open}
    fallback={
      <button type="button" class="wf-test-button wf-overlay" onClick={() => props.onOpen(true)}>
        <IconPlay size={13} />
        Test a request
      </button>
    }
  >
    <WorkflowTestPanel
      definition={props.editor.draft()!}
      names={props.names}
      result={props.editor.testResult()}
      running={props.editor.busy() === 'test'}
      onRun={props.editor.test}
      onResize={props.onResize}
      onClose={() => {
        props.onOpen(false);
        props.onResize(0);
        props.editor.clearRun();
      }}
    />
  </Show>
);

/** The canvas with the draft on it and what floats there, or a placeholder while it loads. */
const WorkflowWorkspace: Component<Props> = (props) => {
  const [testOpen, setTestOpen] = createSignal(false);
  const [testHeight, setTestHeight] = createSignal(0);
  const [panelWidth, setPanelWidth] = createSignal(0);
  const insetBottom = () => {
    if (!testOpen()) return TEST_BUTTON_SPACE;
    return testHeight() > 0 ? testHeight() + TEST_BOX_MARGIN : TEST_BOX_SPACE;
  };
  return (
    <Show
      when={props.editor.draft() && props.editor.layout()}
      fallback={<div class="wf-canvas wf-canvas--loading" aria-busy="true" />}
    >
      <WorkflowCanvas
        definition={props.editor.draft()!}
        layout={props.editor.layout()!}
        selectedId={props.editor.selectedId()}
        issues={props.editor.issues()}
        warnings={props.editor.warnings()}
        connections={props.editor.connections()}
        highlight={props.editor.highlight()}
        steps={props.editor.shownResult()?.steps ?? []}
        catalog={props.routes.catalog()}
        names={props.names}
        busyRoute={props.routes.busy()}
        panelWidth={props.editor.selectedNode() ? panelWidth() : 0}
        insetBottom={insetBottom()}
        openBranch={props.openBranch}
        onSelect={props.editor.select}
        onAdd={props.editor.add}
        onConnect={props.editor.connect}
        onDisconnect={props.editor.disconnect}
        onChangeModel={props.routes.pickers.openModel}
      >
        <WorkflowUndoBar
          notice={props.editor.undoNotice()}
          onUndo={props.editor.undo}
          onDismiss={props.editor.dismissUndo}
        />
        <Show when={props.editor.selectedNode()}>
          {(node) => <StepPanel {...props} node={node()} onWidth={setPanelWidth} />}
        </Show>
        <TestArea {...props} open={testOpen()} onOpen={setTestOpen} onResize={setTestHeight} />
      </WorkflowCanvas>
    </Show>
  );
};

export default WorkflowWorkspace;
