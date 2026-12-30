import { For, Show, createSignal, onMount, type Component, type JSX } from 'solid-js';
import { WORKFLOW_MAX_NODES, type WorkflowNode } from 'manifest-shared';
import { nodeSummary, stepTitle } from '../../services/workflow-display.js';
import type { AddableNodeType } from '../../services/workflow-graph.js';
import type { RouteCatalog } from '../../services/workflow-route-view.js';
import { menuKeyDown, useMenu } from './menu-keys.js';
import {
  IconBlock,
  IconBranch,
  IconClose,
  IconDecision,
  IconLink,
  IconMask,
  IconModel,
  IconRestore,
} from './icons.js';

interface Props {
  x: number;
  y: number;
  /** Height of the canvas the menu opens on: it never runs past its bottom. */
  canvasHeight: number;
  /** The steps this branch can take, in the order they are offered. */
  types: AddableNodeType[];
  /** The steps that already exist and that this branch can be sent to. */
  targets: WorkflowNode[];
  /** True when the branch leads to a step it can be cut from. */
  canDisconnect: boolean;
  /** True when the workflow holds as many steps as it may. */
  full: boolean;
  /** The routes of the key: a Model step goes by the name of its route. */
  catalog: RouteCatalog;
  onPick: (type: AddableNodeType) => void;
  onConnect: (nodeId: string) => void;
  onDisconnect: () => void;
  onClose: () => void;
}

interface Choice {
  type: AddableNodeType;
  title: string;
  hint: string;
  icon: () => JSX.Element;
}

const MENU_MARGIN = 8;

/** What a step that also works after the model does there, on the answer. */
const ANSWER_HINTS: Partial<Record<AddableNodeType, string>> = {
  guard: 'Check the answer, hold it back if flagged',
  decision: 'Ask a decision model about the answer: let it out, hold it for review, or block it',
};

const CHOICES: Record<AddableNodeType, Omit<Choice, 'type'>> = {
  guard: {
    title: 'Guardrail',
    hint: 'Mask, redact or block sensitive data',
    icon: () => <IconMask size={16} />,
  },
  decision: {
    title: 'Decision',
    hint: 'Ask a decision model, branch on its answer',
    icon: () => <IconDecision size={16} />,
  },
  condition: {
    title: 'If',
    hint: 'Branch on metadata, a header or a tag of the key',
    icon: () => <IconBranch size={16} />,
  },
  inference: {
    title: 'Model',
    hint: 'Answer with a model',
    icon: () => <IconModel size={16} />,
  },
  block: {
    title: 'Block',
    hint: 'Stop here and answer with a message',
    icon: () => <IconBlock size={16} />,
  },
  restore: {
    title: 'Restore data',
    hint: 'Put the masked values back in the answer',
    icon: () => <IconRestore size={16} />,
  },
};

interface ItemProps {
  tile: string;
  icon: JSX.Element;
  title: string;
  hint?: string;
  onClick: () => void;
}

const MenuItem: Component<ItemProps> = (props) => (
  <button type="button" role="menuitem" class="wf-menu__item" onClick={() => props.onClick()}>
    <span class={`wf-menu__tile wf-menu__tile--${props.tile}`}>{props.icon}</span>
    <span class="wf-menu__text">
      <span class="wf-menu__title">{props.title}</span>
      <Show when={props.hint}>
        <span class="wf-menu__hint wf-menu__hint--wrap">{props.hint}</span>
      </Show>
    </span>
  </button>
);

/** Where the top of a menu goes so that it ends above the bottom of the canvas. */
export function menuTop(y: number, menuHeight: number, canvasHeight: number): number {
  const lowest = canvasHeight - MENU_MARGIN - menuHeight;
  return Math.max(MENU_MARGIN, Math.min(y, lowest));
}

/** The steps that exist already and that the branch can go to, then the way to cut it. */
const BranchTargets: Component<Props & { alone: boolean }> = (props) => (
  <>
    <Show when={props.targets.length > 0}>
      <div class="wf-menu__heading" classList={{ 'wf-menu__heading--divided': !props.alone }}>
        {props.alone ? 'Send this branch to' : 'Or send this branch to'}
      </div>
      <For each={props.targets}>
        {(node) => (
          <MenuItem
            tile={node.type === 'block' ? 'block' : 'link'}
            icon={node.type === 'block' ? <IconBlock size={16} /> : <IconLink size={15} />}
            title={stepTitle(node, props.catalog)}
            hint={nodeSummary(node, props.catalog)}
            onClick={() => props.onConnect(node.id)}
          />
        )}
      </For>
    </Show>
    <Show when={props.canDisconnect}>
      <div class="wf-menu__divider" role="separator" />
      <MenuItem
        tile="plain"
        icon={<IconClose size={14} />}
        title="Disconnect this branch"
        hint="The branch stays open until you add a step or send it to one"
        onClick={() => props.onDisconnect()}
      />
    </Show>
  </>
);

/** The new steps the branch can take. Behind a model they read the answer, and none branches. */
const NewSteps: Component<Pick<Props, 'types' | 'onPick'>> = (props) => {
  const onAnswer = () => !props.types.includes('condition');
  return (
    <Show when={props.types.length > 0}>
      <div class="wf-menu__heading">{onAnswer() ? 'Add a step on the answer' : 'Add a step'}</div>
      <For each={props.types}>
        {(type) => (
          <MenuItem
            tile={type}
            icon={CHOICES[type].icon()}
            title={CHOICES[type].title}
            hint={(onAnswer() && ANSWER_HINTS[type]) || CHOICES[type].hint}
            onClick={() => props.onPick(type)}
          />
        )}
      </For>
    </Show>
  );
};

/** The choices offered on a branch: a new step, a step that exists, or cutting the branch. */
const WorkflowAddMenu: Component<Props> = (props) => {
  let ref: HTMLDivElement | undefined;
  const [top, setTop] = createSignal(props.y);
  useMenu(
    () => ref,
    () => props.onClose(),
  );
  // Known once drawn: a menu opened low on the canvas moves up to stay whole.
  onMount(() => setTop(menuTop(props.y, ref?.offsetHeight ?? 0, props.canvasHeight)));

  return (
    <div
      ref={ref}
      class="wf-menu"
      role="menu"
      aria-label="Add a step"
      style={{
        left: `${props.x}px`,
        top: `${top()}px`,
        'max-height': `${Math.max(120, props.canvasHeight - MENU_MARGIN * 2)}px`,
      }}
      onKeyDown={menuKeyDown}
    >
      <Show when={props.full}>
        <p class="wf-menu__note" role="note">
          This workflow has {WORKFLOW_MAX_NODES} steps, the most it can hold. Delete a step to add
          another.
        </p>
      </Show>
      <NewSteps types={props.types} onPick={props.onPick} />
      <BranchTargets {...props} alone={props.types.length === 0} />
    </div>
  );
};

export default WorkflowAddMenu;
