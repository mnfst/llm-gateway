import type { Component, JSX } from 'solid-js';
import { GUARDRAIL_PROVIDER_BY_ID, type GuardrailProviderId } from 'manifest-shared';
import { customProviderColor } from '../../services/formatters.js';
import { GUARDRAIL_LOGOS } from '../../services/guardrail-display.js';
import { providerIcon } from '../ProviderIcon.jsx';

/** A plain triangle, in the colour of the text around it. */
const Triangle: Component<{ size: number }> = (props) => (
  <svg width={props.size} height={props.size} viewBox="0 0 24 24" fill="currentColor">
    <path d="M12 2.5 23 21.5H1z" />
  </svg>
);

/** The first letter of the service on a coloured tile: the mark of a provider without a logo. */
const LetterTile: Component<{ name: string }> = (props) => (
  <span class="guardrail-mark__letter" style={{ background: customProviderColor(props.name) }}>
    {props.name.charAt(0).toUpperCase()}
  </span>
);

function logoOf(provider: GuardrailProviderId, size: number): JSX.Element {
  const logo = GUARDRAIL_LOGOS[provider];
  if (logo.from === 'provider') return providerIcon(logo.id, size);
  if (logo.from === 'file') return <img src={logo.src} alt="" width={size} height={size} />;
  if (logo.from === 'triangle') return <Triangle size={size} />;
  return <LetterTile name={GUARDRAIL_PROVIDER_BY_ID[provider].name} />;
}

/**
 * The logo of a service, at the size the provider pages draw theirs: 20px in
 * a row, 24px on a card. Decorative, the name of the service is next to it.
 */
const GuardrailMark: Component<{ provider: GuardrailProviderId; size?: number }> = (props) => {
  const size = () => props.size ?? 20;
  return (
    <span
      class="guardrail-mark"
      classList={{ 'guardrail-mark--lg': size() > 20 }}
      style={{ width: `${size()}px`, height: `${size()}px` }}
      aria-hidden="true"
    >
      {logoOf(props.provider, size())}
    </span>
  );
};

export default GuardrailMark;
