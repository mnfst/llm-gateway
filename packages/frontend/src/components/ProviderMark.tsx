import { Show, type Component } from 'solid-js';
import { customProviderColor } from '../services/formatters.js';
import CatalogLogo from './CatalogLogo.jsx';
import CustomProviderMark from './CustomProviderMark.jsx';
import { providerIcon } from './ProviderIcon.jsx';

interface Props {
  providerId: string;
  name?: string;
  size?: number;
  /** Logo from Manifest's catalog, for a provider without a bundled icon. */
  logo?: string;
}

/** The mark of any provider: bundled icon, catalog logo, or a colored initial. */
const ProviderMark: Component<Props> = (props) => {
  const size = () => props.size ?? 20;
  const label = () => props.name || props.providerId;
  const icon = () =>
    providerIcon(props.providerId, size()) ??
    (props.logo ? <CatalogLogo src={props.logo} size={size()} /> : null);
  return (
    <Show
      when={!props.providerId.startsWith('custom:')}
      fallback={<CustomProviderMark provider={props.providerId} name={props.name} size={size()} />}
    >
      <Show
        when={icon()}
        fallback={
          <span
            style={{
              display: 'inline-flex',
              'align-items': 'center',
              'justify-content': 'center',
              width: `${size()}px`,
              height: `${size()}px`,
              'border-radius': '4px',
              'font-size': size() > 20 ? '12px' : '11px',
              'font-weight': '600',
              color: 'white',
              background: customProviderColor(label()),
            }}
          >
            {label().charAt(0).toUpperCase()}
          </span>
        }
      >
        {(resolved) => (
          <span
            style={`display: flex; align-items: center; width: ${size()}px; height: ${size()}px;`}
          >
            {resolved()}
          </span>
        )}
      </Show>
    </Show>
  );
};

export default ProviderMark;
