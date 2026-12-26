import { Show, type Component } from 'solid-js';
import Select from './Select.jsx';
import '../styles/tag-group-select.css';

interface Props {
  /** The account's tag names. */
  names: string[];
  /** The tag name the chart groups by, or null when it groups by something else. */
  active: string | null;
  onSelect: (name: string) => void;
}

/**
 * The chart's "By tag" grouping: one dropdown of tag names next to the
 * "By key" / "By platform" buttons, however many names the account uses.
 * Reads "By <name>" and looks pressed while a tag grouping is on. Renders
 * nothing for an account without tags.
 */
const TagGroupSelect: Component<Props> = (props) => (
  <Show when={props.names.length > 0}>
    <div
      class="tag-group-select"
      classList={{ 'tag-group-select--active': props.active !== null }}
      data-testid="tag-group-select"
    >
      <Select
        options={props.names.map((name) => ({ label: name, value: name }))}
        value={props.active ?? ''}
        onChange={props.onSelect}
        displayValue={props.active !== null ? `By ${props.active}` : 'By tag'}
        label={props.active !== null ? `Group by tag: ${props.active}` : 'Group by tag'}
      />
    </div>
  </Show>
);

export default TagGroupSelect;
