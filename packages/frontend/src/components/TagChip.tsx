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
 * A key's tags as a row of chips, sorted by name: the API returns them in
 * database order, which the reader cannot predict. Renders nothing without tags.
 */
export const TagChips: Component<{
  tags?: Tags | null;
  class?: string;
  /** See TagChip: for chips inside another link. */
  onOpen?: (path: string) => void;
}> = (props) => {
  const entries = () => Object.entries(props.tags ?? {}).sort(([a], [b]) => a.localeCompare(b));
  return (
    <Show when={entries().length > 0}>
      <span class={`tag-chips${props.class ? ` ${props.class}` : ''}`}>
        <For each={entries()}>
          {([name, value]) => <TagChip name={name} value={value} onOpen={props.onOpen} />}
        </For>
      </span>
    </Show>
  );
};

export default TagChip;
