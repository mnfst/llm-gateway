import { Show, type Component } from 'solid-js';
import { customProviderColor } from '../services/formatters.js';
import { providerIcon } from './ProviderIcon.jsx';

interface Props {
  providerId: string;
  name: string;
  size?: number;
}

/** The mark of a provider: its logo, or a colored initial. */
const ProviderMark: Component<Props> = (props) => {
  const size = () => props.size ?? 20;
  const label = () => props.name || props.providerId;
  return (
    <Show
      when={providerIcon(props.providerId, size())}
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
      {(icon) => (
        <span
          style={`display: flex; align-items: center; width: ${size()}px; height: ${size()}px;`}
        >
          {icon()}
        </span>
      )}
    </Show>
  );
};

export default ProviderMark;
