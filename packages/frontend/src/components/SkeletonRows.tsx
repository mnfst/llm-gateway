import { For, type Component } from 'solid-js';
import SkeletonText from './SkeletonText.jsx';

interface SkeletonRowsProps {
  rows: number;
  /** One CSS width per column. */
  widths: string[];
  /** Height of a real row's content, when something in it is taller than text. */
  lineHeight?: string;
}

/** Table body rows shown while the data of a `data-table` loads. */
const SkeletonRows: Component<SkeletonRowsProps> = (props) => (
  <For each={Array.from({ length: props.rows })}>
    {() => (
      <tr>
        <For each={props.widths}>
          {(width) => (
            <td style={{ 'line-height': props.lineHeight }}>
              <SkeletonText width={width} />
            </td>
          )}
        </For>
      </tr>
    )}
  </For>
);

export default SkeletonRows;
