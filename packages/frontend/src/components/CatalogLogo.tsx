import { Show, type Component } from 'solid-js';

interface Props {
  /** A base64 data: image from Manifest's catalog. */
  src: string;
  size: number;
}

const SVG_DATA = 'data:image/svg+xml;base64,';

/** A one-color logo is drawn with `currentColor`, which an <img> would always paint black. */
function followsTextColor(src: string): boolean {
  if (!src.startsWith(SVG_DATA)) return false;
  try {
    return atob(src.slice(SVG_DATA.length)).includes('currentColor');
  } catch {
    return false;
  }
}

/** A provider logo from the catalog. One-color logos take the text color, light or dark. */
const CatalogLogo: Component<Props> = (props) => (
  <Show
    when={followsTextColor(props.src)}
    fallback={
      <img
        src={props.src}
        alt=""
        width={props.size}
        height={props.size}
        style={{ display: 'block', 'flex-shrink': '0', 'object-fit': 'contain' }}
      />
    }
  >
    <span
      class="catalog-logo--text-color"
      aria-hidden="true"
      style={{
        width: `${props.size}px`,
        height: `${props.size}px`,
        '--catalog-logo': `url("${props.src}")`,
      }}
    />
  </Show>
);

export default CatalogLogo;
