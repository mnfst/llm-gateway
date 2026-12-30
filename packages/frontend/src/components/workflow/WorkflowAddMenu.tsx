import { For, Show, onCleanup, onMount, type Component, type JSX } from 'solid-js';
import type { WorkflowNode } from 'manifest-shared';
import type { AvailableModel } from '../../services/api.js';
import { routeModelLabel } from '../../services/workflow-display.js';
import type { AddableNodeType } from '../../services/workflow-graph.js';
import {
  IconBlock,
  IconBranch,
  IconDecision,
  IconLink,
  IconMask,
  IconModel,
  IconRestore,
  IconShield,
} from './icons.js';

interface Props {
  x: number;
  y: number;
  /** The steps this branch can take, in the order they are offered. */
  types: AddableNodeType[];
  connectable: WorkflowNode[];
  models: AvailableModel[];
  onPick: (type: AddableNodeType) => void;
  onConnect: (nodeId: string) => void;
  onClose: () => void;
}

interface Choice {
  type: AddableNodeType;
  title: string;
  hint: string;
  icon: () => JSX.Element;
}

/** What a step that also works after the model does there, on the answer. */
const ANSWER_HINTS: Partial<Record<AddableNodeType, string>> = {
  guard: 'Check the answer, hold it back if flagged',
  decision: 'Ask a decision model about the answer: let it out, hold it for review, or block it',
};

const CHOICES: Record<AddableNodeType, Omit<Choice, 'type'>> = {
  guard: {
    title: 'Guardrail',
    hint: 'Mask, remove or block sensitive data',
    icon: () => <IconMask size={16} />,
  },
  decision: {
    title: 'Decision',
    hint: 'Ask a decision model, branch on its answer',
    icon: () => <IconDecision size={16} />,
  },
  classifier: {
    title: 'AI check',
    hint: 'Ask a model a yes/no question',
    icon: () => <IconShield size={16} />,
  },
  condition: {
    title: 'If',
    hint: 'Branch on metadata or a header',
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
  hint: string;
  onClick: () => void;
}

const MenuItem: Component<ItemProps> = (props) => (
  <button type="button" role="menuitem" class="wf-menu__item" onClick={() => props.onClick()}>
    <span class={`wf-menu__tile wf-menu__tile--${props.tile}`}>{props.icon}</span>
    <span class="wf-menu__text">
      <span class="wf-menu__title">{props.title}</span>
      <span class="wf-menu__hint wf-menu__hint--wrap">{props.hint}</span>
    </span>
  </button>
);

/** Closes the menu on a click outside it or on Escape, and focuses its first choice. */
function dismissable(menu: () => HTMLElement | undefined, onClose: () => void): void {
  const onPointerDown = (event: PointerEvent) => {
    const element = menu();
    if (element && !element.contains(event.target as Node)) onClose();
  };
  const onKeyDown = (event: KeyboardEvent) => {
    if (event.key === 'Escape') onClose();
  };
  onMount(() => {
    document.addEventListener('pointerdown', onPointerDown, true);
    document.addEventListener('keydown', onKeyDown);
    menu()?.querySelector('button')?.focus();
  });
  onCleanup(() => {
    document.removeEventListener('pointerdown', onPointerDown, true);
    document.removeEventListener('keydown', onKeyDown);
  });
}

/** The choices offered on a branch: a new step, or an existing model to join. */
const WorkflowAddMenu: Component<Props> = (props) => {
  let ref: HTMLDivElement | undefined;
  const existing = () => (props.types.includes('inference') ? props.connectable : []);
  // Behind a model, no branching step is offered: the steps there read the answer.
  const onAnswer = () => props.types.length > 0 && !props.types.includes('condition');
  const choices = (): Choice[] =>
    props.types.map((type) => ({
      type,
      ...CHOICES[type],
      hint: (onAnswer() && ANSWER_HINTS[type]) || CHOICES[type].hint,
    }));
  dismissable(
    () => ref,
    () => props.onClose(),
  );

  return (
    <div
      ref={ref}
      class="wf-menu"
      role="menu"
      aria-label="Add a step"
      style={{ left: `${props.x}px`, top: `${props.y}px` }}
    >
      <div class="wf-menu__heading">{onAnswer() ? 'Add a step on the answer' : 'Add a step'}</div>
      <For each={choices()}>
        {(choice) => (
          <MenuItem
            tile={choice.type}
            icon={choice.icon()}
            title={choice.title}
            hint={choice.hint}
            onClick={() => props.onPick(choice.type)}
          />
        )}
      </For>
      <Show when={existing().length > 0}>
        <div class="wf-menu__heading wf-menu__heading--divided">Or send to an existing model</div>
        <For each={existing()}>
          {(node) => (
            <MenuItem
              tile="link"
              icon={<IconLink size={15} />}
              title={node.label || 'Model'}
              hint={routeModelLabel(node.type === 'inference' ? node.route : null, props.models)}
              onClick={() => props.onConnect(node.id)}
            />
          )}
        </For>
      </Show>
    </div>
  );
};

export default WorkflowAddMenu;
