import { For, Show, createSignal, type Component } from 'solid-js';
import { WORKFLOW_TEMPLATES, type WorkflowTemplateId } from 'manifest-shared';
import { menuKeyDown, useMenu } from './menu-keys.js';
import { IconTemplate } from './icons.js';

interface Props {
  disabled?: boolean;
  onTemplate: (id: WorkflowTemplateId) => void;
}

interface ListProps {
  /** The button and its menu: a click outside both closes the menu. */
  root: () => HTMLElement | undefined;
  onPick: (id: WorkflowTemplateId) => void;
  onClose: () => void;
}

const TemplateList: Component<ListProps> = (props) => {
  useMenu(props.root, props.onClose);
  return (
    <div
      class="wf-menu wf-templates__menu"
      role="menu"
      aria-label="Start from a template"
      onKeyDown={menuKeyDown}
    >
      <div class="wf-menu__heading">Start from a template</div>
      <p class="wf-menu__note">
        A template replaces the steps on the canvas. Nothing is saved until you save.
      </p>
      <For each={[...WORKFLOW_TEMPLATES]}>
        {(template) => (
          <button
            type="button"
            role="menuitem"
            class="wf-menu__item"
            onClick={() => props.onPick(template.id)}
          >
            <span class="wf-menu__text">
              <span class="wf-menu__title">{template.name}</span>
              <span class="wf-menu__hint wf-menu__hint--wrap">{template.description}</span>
            </span>
          </button>
        )}
      </For>
    </div>
  );
};

/** Ready-made workflows: picking one replaces the draft on the canvas, and can be undone. */
const WorkflowTemplateMenu: Component<Props> = (props) => {
  let root: HTMLDivElement | undefined;
  const [open, setOpen] = createSignal(false);
  const pick = (id: WorkflowTemplateId) => {
    setOpen(false);
    props.onTemplate(id);
  };
  return (
    <div ref={root} class="wf-templates">
      <button
        type="button"
        class="btn btn--outline btn--sm"
        aria-haspopup="menu"
        aria-expanded={open()}
        disabled={props.disabled}
        onClick={() => setOpen(!open())}
      >
        <IconTemplate size={13} />
        Templates
      </button>
      <Show when={open()}>
        <TemplateList root={() => root} onPick={pick} onClose={() => setOpen(false)} />
      </Show>
    </div>
  );
};

export default WorkflowTemplateMenu;
