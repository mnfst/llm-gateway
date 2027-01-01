import type { AuthType } from 'manifest-shared';
import type { Component } from 'solid-js';

/** One drawing per way to pay: a key, a cycle that renews, a machine. */
export const PAY_ICON_PATHS: Record<AuthType, string> = {
  api_key: 'M3 12a4.5 4.5 0 1 0 9 0a4.5 4.5 0 1 0-9 0ZM12 12h10M18 12v4M22 12v3',
  subscription: 'M20 11a8 8 0 0 0-14.9-3M4 4v4h4M4 13a8 8 0 0 0 14.9 3M20 20v-4h-4',
  local: 'M4 5h16v11H4zM2 20h20',
};

/**
 * How a provider is paid ("Pay per use", "Subscription"), as a slanted tag: its
 * icon in a box of its own on the left, in the colour of the way to pay, then
 * the label. Icon and text stay upright.
 */
const PayTag: Component<{ type: AuthType; label: string }> = (props) => (
  <span class={`pay-tag pay-tag--${props.type}`}>
    <span class="pay-tag__icon">
      <svg
        width="12"
        height="12"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        stroke-width="2"
        stroke-linecap="round"
        stroke-linejoin="round"
        aria-hidden="true"
      >
        <path d={PAY_ICON_PATHS[props.type]} />
      </svg>
    </span>
    <span class="pay-tag__label">{props.label}</span>
  </span>
);

export default PayTag;
