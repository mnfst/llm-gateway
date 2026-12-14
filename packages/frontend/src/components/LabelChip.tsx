import { For, Show, type Component } from 'solid-js';
import { formatLabel, type Labels } from 'manifest-shared';
import '../styles/labels.css';

/**
 * One label, printed "name: value". Plain text for now: from S5 on it links to
 * the label page /labels/<name>/<value>.
 */
const LabelChip: Component<{ name: string; value: string }> = (props) => (
  <span class="label-chip" title={formatLabel(props.name, props.value)}>
    {formatLabel(props.name, props.value)}
  </span>
);

/**
 * A key's labels as a row of chips, sorted by name: the API returns them in
 * database order, which the reader cannot predict. Renders nothing without labels.
 */
export const LabelChips: Component<{ labels?: Labels | null; class?: string }> = (props) => {
  const entries = () => Object.entries(props.labels ?? {}).sort(([a], [b]) => a.localeCompare(b));
  return (
    <Show when={entries().length > 0}>
      <span class={`label-chips${props.class ? ` ${props.class}` : ''}`}>
        <For each={entries()}>{([name, value]) => <LabelChip name={name} value={value} />}</For>
      </span>
    </Show>
  );
};

export default LabelChip;
