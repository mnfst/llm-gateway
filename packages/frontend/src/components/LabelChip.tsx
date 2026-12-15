import { For, Show, type Component } from 'solid-js';
import { formatLabel, type Labels } from 'manifest-shared';
import { labelPagePath } from '../services/label-filters.js';
import '../styles/labels.css';

interface LabelChipProps {
  name: string;
  value: string;
  /**
   * Set when the chip sits inside another link (a Keys list card). The chip
   * then renders as a span with the link role, stops the click before the
   * outer link or the router sees it, and opens the label page through this
   * callback: an `<a>` cannot sit inside another `<a>`.
   */
  onOpen?: (path: string) => void;
}

/**
 * One label, printed "name: value". It links to the label page
 * /labels/<name>/<value>. A plain `<a>` is enough: the router handles every
 * same-origin link click.
 */
const LabelChip: Component<LabelChipProps> = (props) => {
  const text = () => formatLabel(props.name, props.value);
  const path = () => labelPagePath(props.name, props.value);
  const open = (event: Event) => {
    event.preventDefault();
    event.stopPropagation();
    props.onOpen!(path());
  };
  return (
    <Show
      when={props.onOpen}
      fallback={
        <a class="label-chip label-chip--link" href={path()} title={text()}>
          {text()}
        </a>
      }
    >
      <span
        class="label-chip label-chip--link"
        role="link"
        tabIndex={0}
        title={text()}
        data-href={path()}
        on:click={open}
        on:keydown={(event: KeyboardEvent) => {
          if (event.key === 'Enter') open(event);
        }}
      >
        {text()}
      </span>
    </Show>
  );
};

/**
 * A key's labels as a row of chips, sorted by name: the API returns them in
 * database order, which the reader cannot predict. Renders nothing without labels.
 */
export const LabelChips: Component<{
  labels?: Labels | null;
  class?: string;
  /** See LabelChip: for chips inside another link. */
  onOpen?: (path: string) => void;
}> = (props) => {
  const entries = () => Object.entries(props.labels ?? {}).sort(([a], [b]) => a.localeCompare(b));
  return (
    <Show when={entries().length > 0}>
      <span class={`label-chips${props.class ? ` ${props.class}` : ''}`}>
        <For each={entries()}>
          {([name, value]) => <LabelChip name={name} value={value} onOpen={props.onOpen} />}
        </For>
      </span>
    </Show>
  );
};

export default LabelChip;
