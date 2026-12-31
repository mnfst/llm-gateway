import { Show, type Component } from 'solid-js';
import { makerLogo } from '../MakerLogo.jsx';
import { customProviderLogo, modelIcon, providerIcon } from '../ProviderIcon.jsx';

export interface ProviderLogoProps {
  id: string;
  name: string;
  size: number;
  /** Set in front of a model's name: the model's own logo comes first, then its maker's. */
  model?: string;
  /** Say the name to screen readers. Leave it out when the name is written next to the logo. */
  named?: boolean;
}

/**
 * The logo of a provider, or of a model (its own, else its maker's), or the
 * first letter of the name when nobody has one.
 */
const ProviderLogo: Component<ProviderLogoProps> = (props) => {
  const logo = () =>
    (props.model ? modelIcon(props.model, props.size) : null) ??
    providerIcon(props.id, props.size) ??
    customProviderLogo(props.name, props.size) ??
    makerLogo(props.id, props.name, props.size);
  return (
    <span
      class="provider-logo"
      style={{
        width: `${props.size}px`,
        height: `${props.size}px`,
        '--logo-size': `${props.size}px`,
      }}
      role={props.named ? 'img' : undefined}
      aria-label={props.named ? props.name : undefined}
      aria-hidden={props.named ? undefined : 'true'}
    >
      <Show
        when={logo()}
        fallback={
          <span class="provider-logo__letter">
            {(props.name || props.id).charAt(0).toUpperCase()}
          </span>
        }
      >
        {(image) => image()}
      </Show>
    </span>
  );
};

export default ProviderLogo;
