import { createUniqueId, For, Show, type Component } from 'solid-js';
import { allowedModelKey, replacedModel, type ModelUse, type ModelUses } from 'manifest-shared';
import {
  choiceLabel,
  choiceReason,
  NONE,
  noneText,
  optionsFor,
  useText,
} from '../../services/model-replace.js';

/** One use of a model and what takes its place: a model the key may use, or none. */
const UseRow: Component<{
  use: ModelUse;
  data: ModelUses;
  value: string;
  onChange: (value: string) => void;
}> = (props) => {
  const options = () => optionsFor(props.use, props.data);
  const chosen = () =>
    options().find(({ choice }) => allowedModelKey(choice) === props.value)?.choice;
  const from = () => replacedModel(props.use, props.data.choices);
  const id = createUniqueId();
  return (
    <div class="replace-model__use">
      <label for={id}>{useText(props.use)}</label>
      <select
        id={id}
        class="select"
        value={props.value}
        onChange={(event) => props.onChange(event.currentTarget.value)}
      >
        <option value="" disabled>
          Choose a model
        </option>
        <For each={options()}>
          {({ choice }) => <option value={allowedModelKey(choice)}>{choiceLabel(choice)}</option>}
        </For>
        <option value={NONE}>No replacement</option>
      </select>
      <span class="replace-model__why">
        <Show when={chosen()} fallback={props.value === NONE ? noneText(props.use) : ''}>
          {(choice) => choiceReason(from(), choice())}
        </Show>
        <Show when={options().length === 0 && props.value !== NONE}>
          {' '}
          This key may use no other model that is on.
        </Show>
      </span>
      <Show when={props.use.has_params && chosen()}>
        <span class="replace-model__why">
          Its parameters stay with this model: the new one starts with its defaults.
        </span>
      </Show>
    </div>
  );
};

export default UseRow;
