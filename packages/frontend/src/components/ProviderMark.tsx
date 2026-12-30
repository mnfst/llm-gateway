import { Show, type Component } from 'solid-js';
import { customProviderColor } from '../services/formatters.js';
import { providerIcon } from './ProviderIcon.jsx';

interface Props {
  providerId: string;
  name: string;
  size?: number;
  /** Logo from Manifest's catalog, for a provider without a bundled icon. */
  logo?: string;
}

/** A provider's bundled icon, else its catalog logo, else a colored initial. */
const ProviderMark: Component<Props> = (props) => {
  const size = () => props.size ?? 20;
  const icon = () =>
    providerIcon(props.providerId, size()) ??
    (props.logo ? (
      <img src={props.logo} alt="" width={size()} height={size()} style="border-radius: 4px;" />
    ) : null);
  return (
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
            background: customProviderColor(props.name || props.providerId),
          }}
        >
          {(props.name || props.providerId).charAt(0).toUpperCase()}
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
  );
};

export default ProviderMark;
