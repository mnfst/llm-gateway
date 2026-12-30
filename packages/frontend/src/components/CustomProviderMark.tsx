import { onMount, type Component, type JSX } from 'solid-js';
import { knownCustomProvider } from '../services/custom-provider-index.js';
import { customProviderColor } from '../services/formatters.js';
import {
  linkedCatalogProvider,
  loadLinkedCatalogProvider,
} from '../services/provider-catalog-store.js';
import { stripCustomPrefix } from '../services/routing-utils.js';
import CatalogLogo from './CatalogLogo.jsx';
import { customProviderLogo } from './ProviderIcon.jsx';

interface Props {
  /** `custom:<id>`, or a stored model id `custom:<id>/<model>`. */
  provider: string | null | undefined;
  /** The provider's name, when the caller has it. */
  name?: string | null;
  size?: number;
  /** Its address, when the caller has it: some known brands are recognised by it. */
  baseUrl?: string;
  /** Lets a hand-added gateway show the logo of the vendor behind the model. */
  model?: string | null;
}

function letterStyle(size: number, name: string): JSX.CSSProperties {
  const font = size < 16 ? 8 : size < 20 ? 9 : size < 24 ? 11 : size < 32 ? 12 : 16;
  return {
    background: customProviderColor(name),
    width: `${size}px`,
    height: `${size}px`,
    'font-size': `${font}px`,
    'flex-shrink': '0',
    'border-radius': size < 20 ? '50%' : size < 32 ? '4px' : '8px',
  };
}

/**
 * The mark of a provider stored as a custom one: the catalog's logo when it was
 * connected from Manifest's catalog, else a known brand logo, else its initial.
 */
const CustomProviderMark: Component<Props> = (props) => {
  onMount(() => void loadLinkedCatalogProvider(props.provider));
  const size = () => props.size ?? 16;
  const name = () => props.name || knownCustomProvider(props.provider)?.name || '';
  const initial = () =>
    (name() || stripCustomPrefix(props.model ?? '') || 'C').charAt(0).toUpperCase();
  const mark = () => {
    const logo = linkedCatalogProvider(props.provider)?.logo;
    if (logo) return <CatalogLogo src={logo} size={size()} />;
    return (
      customProviderLogo(
        name(),
        size(),
        props.baseUrl ?? knownCustomProvider(props.provider)?.base_url,
        props.model ?? undefined,
      ) ?? (
        <span class="provider-card__logo-letter" style={letterStyle(size(), name())}>
          {initial()}
        </span>
      )
    );
  };
  return (
    <span
      class="custom-provider-mark"
      title={name() || undefined}
      style="display: inline-flex; flex-shrink: 0;"
    >
      {mark()}
    </span>
  );
};

export default CustomProviderMark;
