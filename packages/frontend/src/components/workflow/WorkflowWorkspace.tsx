import { Show, createSignal, type Component } from 'solid-js';
import type { WorkflowNode } from 'manifest-shared';
import type { AvailableModel, CustomProviderData } from '../../services/api.js';
import type { WorkflowEditor } from '../../services/workflow-editor.js';
import { followsUnsure, isAnswerStep, type PortRef } from '../../services/workflow-graph.js';
import WorkflowCanvas from './WorkflowCanvas.js';
import WorkflowInspector from './WorkflowInspector.js';
import WorkflowTestPanel from './WorkflowTestPanel.js';
import WorkflowUndoBar from './WorkflowUndoBar.js';
import { IconPlay } from './icons.js';

interface Props {
  editor: WorkflowEditor;
  models: AvailableModel[];
  customProviders: CustomProviderData[];
  /** True while a dialog is open above the step drawer (the model picker, a request). */
  dialogOpen: boolean;
  /** An open branch whose menu must open on the canvas. */
  openBranch: PortRef | null;
  onPickModel: (nodeId: string) => void;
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

/** The settings of the selected step, wired to the editor. */
const StepPanel: Component<StepPanelProps> = (props) => {
  const draft = () => props.editor.draft();
  const id = () => props.node.id;
  return (
    <WorkflowInspector
      node={props.node}
      onAnswer={!!draft() && isAnswerStep(draft()!, id())}
      afterUnsure={!!draft() && followsUnsure(draft()!, id())}
      issues={props.editor.issues().filter((issue) => issue.nodeId === id())}
      warnings={props.editor.warnings().filter((warning) => warning.nodeId === id())}
      models={props.models}
      customProviders={props.customProviders}
      dirty={props.editor.dirty()}
      saving={props.editor.busy() === 'save'}
      suspended={props.dialogOpen}
      onChange={(patch) => props.editor.change(id(), patch)}
      onPickModel={() => props.onPickModel(id())}
      onSwap={() => props.editor.swap(id())}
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
        Test workflow
      </button>
    }
  >
    <WorkflowTestPanel
      definition={props.editor.draft()!}
      models={props.models}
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
        models={props.models}
        customProviders={props.customProviders}
        panelWidth={props.editor.selectedNode() ? panelWidth() : 0}
        insetBottom={insetBottom()}
        openBranch={props.openBranch}
        onSelect={props.editor.select}
        onAdd={props.editor.add}
        onConnect={props.editor.connect}
        onDisconnect={props.editor.disconnect}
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
