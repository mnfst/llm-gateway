import { For, Show, type Component, type JSX, type ParentComponent } from 'solid-js';
import type { ModelRoute } from 'manifest-shared';
import type { AvailableModel, CustomProviderData } from '../../services/api.js';
import { authLabel } from '../AuthBadge.js';
import { routeModelLabel } from '../../services/workflow-display.js';
import { routeIcon } from './RouteLabel.js';
import { IconChevron } from './icons.js';

interface FieldProps {
  label: string;
  for?: string;
  hint?: JSX.Element;
}

/** Label, control and optional help line of one setting in the side panel. */
export const Field: ParentComponent<FieldProps> = (props) => (
  <div class="wf-field">
    <label class="wf-field__label" for={props.for}>
      {props.label}
    </label>
    {props.children}
    <Show when={props.hint}>
      <p class="wf-field__hint">{props.hint}</p>
    </Show>
  </div>
);

interface SegmentedProps<T extends string> {
  label: string;
  value: T;
  options: { value: T; label: string }[];
  onChange: (value: T) => void;
}

/** Two or three mutually exclusive choices shown side by side. */
export function Segmented<T extends string>(props: SegmentedProps<T>): JSX.Element {
  return (
    <div class="wf-segmented" role="radiogroup" aria-label={props.label}>
      <For each={props.options}>
        {(option) => (
          <button
            type="button"
            role="radio"
            aria-checked={props.value === option.value}
            class="wf-segmented__option"
            classList={{ 'wf-segmented__option--active': props.value === option.value }}
            onClick={() => props.onChange(option.value)}
          >
            {option.label}
          </button>
        )}
      </For>
    </div>
  );
}

interface ModelButtonProps {
  route: ModelRoute | null;
  models: AvailableModel[];
  customProviders: CustomProviderData[];
  onClick: () => void;
}

/** The chosen model; opens the model picker above the canvas. */
export const ModelButton: Component<ModelButtonProps> = (props) => (
  <button
    type="button"
    class="wf-model-button"
    classList={{ 'wf-model-button--empty': !props.route }}
    onClick={() => props.onClick()}
  >
    <span class="wf-model-button__icon">{routeIcon(props.route, props.customProviders, 20)}</span>
    <span class="wf-model-button__text">
      <span class="wf-model-button__name">{routeModelLabel(props.route, props.models)}</span>
      <Show when={props.route}>
        {(route) => <span class="wf-model-button__meta">{authLabel(route().authType)}</span>}
      </Show>
    </span>
    <span class="wf-model-button__action">
      {props.route ? 'Change' : 'Choose'}
      <IconChevron size={14} />
    </span>
  </button>
);
