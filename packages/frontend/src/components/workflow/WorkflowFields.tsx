import { For, Show, type Component, type JSX, type ParentComponent } from 'solid-js';
import type { ModelRoute } from 'manifest-shared';
import type { AvailableModel, CustomProviderData } from '../../services/api.js';
import { authLabel } from '../AuthBadge.js';
import { routeModelLabel } from '../../services/workflow-route-view.js';
import { routeIcon } from './RouteLabel.js';
import { IconChevron } from './icons.js';
import '../../styles/workflow-guardrail.css';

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

const RADIO_STEPS: Record<string, number> = {
  ArrowRight: 1,
  ArrowDown: 1,
  ArrowLeft: -1,
  ArrowUp: -1,
};

/**
 * Arrow keys in a group of radio buttons: the next or the previous one is
 * chosen and takes focus, as in a native group. Home and End go to the ends.
 */
export function radioKeyDown(event: KeyboardEvent): void {
  const group = (event.currentTarget as HTMLElement).closest('[role="radiogroup"]');
  if (!group) return;
  const radios = [...group.querySelectorAll<HTMLElement>('[role="radio"]:not([disabled])')];
  const at = radios.indexOf(event.currentTarget as HTMLElement);
  const step = RADIO_STEPS[event.key];
  let next = -1;
  if (step) next = (at + step + radios.length) % radios.length;
  else if (event.key === 'Home') next = 0;
  else if (event.key === 'End') next = radios.length - 1;
  const target = radios[next];
  if (!target) return;
  event.preventDefault();
  target.focus();
  target.click();
}

/** One Tab stop per group: the chosen radio, or the first one while none is chosen. */
export function radioTabIndex(checked: boolean, index: number, anyChecked: boolean): 0 | -1 {
  return checked || (!anyChecked && index === 0) ? 0 : -1;
}

interface SegmentedProps<T extends string> {
  label: string;
  value: T;
  /** An option that is `disabled` shows, and cannot be chosen. */
  options: { value: T; label: string; disabled?: boolean }[];
  onChange: (value: T) => void;
}

/** Two or three mutually exclusive choices shown side by side. */
export function Segmented<T extends string>(props: SegmentedProps<T>): JSX.Element {
  const anyChecked = () => props.options.some((option) => option.value === props.value);
  return (
    <div class="wf-segmented" role="radiogroup" aria-label={props.label}>
      <For each={props.options}>
        {(option, index) => (
          <button
            type="button"
            role="radio"
            aria-checked={props.value === option.value}
            tabindex={radioTabIndex(props.value === option.value, index(), anyChecked())}
            class="wf-segmented__option"
            classList={{ 'wf-segmented__option--active': props.value === option.value }}
            disabled={option.disabled}
            onClick={() => props.onChange(option.value)}
            onKeyDown={radioKeyDown}
          >
            {option.label}
          </button>
        )}
      </For>
    </div>
  );
}

interface RadioListProps<T extends string> {
  label: string;
  value: T;
  options: { value: T; label: string }[];
  onChange: (value: T) => void;
}

/** Mutually exclusive choices whose names are too long to sit side by side: one per line. */
export function RadioList<T extends string>(props: RadioListProps<T>): JSX.Element {
  const anyChecked = () => props.options.some((option) => option.value === props.value);
  return (
    <div class="wf-guardrails" role="radiogroup" aria-label={props.label}>
      <For each={props.options}>
        {(option, index) => (
          <button
            type="button"
            role="radio"
            aria-checked={props.value === option.value}
            tabindex={radioTabIndex(props.value === option.value, index(), anyChecked())}
            class="wf-guardrail wf-guardrail--plain"
            classList={{ 'wf-guardrail--on': props.value === option.value }}
            onClick={() => props.onChange(option.value)}
            onKeyDown={radioKeyDown}
          >
            <span class="wf-guardrail__mark" aria-hidden="true" />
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
  disabled?: boolean;
  onClick: () => void;
}

/**
 * The model of a route; opens the model picker above the canvas. It is named
 * by what it does, and described by the model it shows.
 */
export const ModelButton: Component<ModelButtonProps> = (props) => (
  <button
    type="button"
    class="wf-model-button"
    classList={{ 'wf-model-button--empty': !props.route }}
    aria-label={props.route ? 'Change model' : 'Choose a model'}
    aria-describedby="wf-model-button-name"
    disabled={props.disabled}
    onClick={() => props.onClick()}
  >
    <span class="wf-model-button__icon">{routeIcon(props.route, props.customProviders, 20)}</span>
    <span class="wf-model-button__text">
      <span class="wf-model-button__name" id="wf-model-button-name">
        {routeModelLabel(props.route, props.models)}
      </span>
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
