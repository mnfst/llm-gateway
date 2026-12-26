import { For, Show, type Component } from 'solid-js';
import { formatTag, type Tags } from 'manifest-shared';
import { tagPagePath } from '../services/tag-filters.js';
import '../styles/tags.css';

interface TagChipProps {
  name: string;
  value: string;
  /**
   * Set when the chip sits inside another link (a Keys list card). The chip
   * then renders as a span with the link role, stops the click before the
   * outer link or the router sees it, and opens the tag page through this
   * callback: an `<a>` cannot sit inside another `<a>`.
   */
  onOpen?: (path: string) => void;
}

/**
 * One tag, printed "name: value". It links to the tag page
 * /tags/<name>/<value>. A plain `<a>` is enough: the router handles every
 * same-origin link click.
 */
const TagChip: Component<TagChipProps> = (props) => {
  const text = () => formatTag(props.name, props.value);
  const path = () => tagPagePath(props.name, props.value);
  const open = (event: Event) => {
    event.preventDefault();
    event.stopPropagation();
    props.onOpen!(path());
  };
  return (
    <Show
      when={props.onOpen}
      fallback={
        <a class="tag-chip tag-chip--link" href={path()} title={text()}>
          {text()}
        </a>
      }
    >
      <span
        class="tag-chip tag-chip--link"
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
 * The "+N" chip that stands for the tags a capped row does not print. Not a
 * link: its title and accessible name list them.
 */
const MoreTagsChip: Component<{ rest: [string, string][] }> = (props) => {
  const list = () => props.rest.map(([name, value]) => formatTag(name, value)).join(', ');
  return (
    <span
      class="tag-chip tag-chip--more"
      role="img"
      title={list()}
      aria-label={`${props.rest.length} more: ${list()}`}
    >
      +{props.rest.length}
    </span>
  );
};

/**
 * A key's tags as a row of chips, sorted by name: the API returns them in
 * database order, which the reader cannot predict. Renders nothing without tags.
 * With `max`, prints the first `max` chips and one "+N" chip for the rest, so
 * a key with many tags keeps a table row or card narrow.
 */
export const TagChips: Component<{
  tags?: Tags | null;
  class?: string;
  /** See TagChip: for chips inside another link. */
  onOpen?: (path: string) => void;
  /** Most chips printed; the rest collapse into "+N". Unset prints all. */
  max?: number;
}> = (props) => {
  const entries = () => Object.entries(props.tags ?? {}).sort(([a], [b]) => a.localeCompare(b));
  const shown = () => (props.max === undefined ? entries() : entries().slice(0, props.max));
  const rest = () => entries().slice(shown().length);
  return (
    <Show when={entries().length > 0}>
      <span class={`tag-chips${props.class ? ` ${props.class}` : ''}`}>
        <For each={shown()}>
          {([name, value]) => <TagChip name={name} value={value} onOpen={props.onOpen} />}
        </For>
        <Show when={rest().length > 0}>
          <MoreTagsChip rest={rest()} />
        </Show>
      </span>
    </Show>
  );
};

export default TagChip;
