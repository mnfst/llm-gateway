import type { Component } from 'solid-js';
import type { GuardrailProviderId } from 'manifest-shared';
import { GUARDRAIL_MONOGRAMS } from '../../services/guardrail-display.js';

/** The logo of a guardrail: a coloured tile with its letters. Decorative, its name is next to it. */
const GuardrailMark: Component<{ provider: GuardrailProviderId }> = (props) => (
  <span class={`guardrail-mark guardrail-mark--${props.provider}`} aria-hidden="true">
    {GUARDRAIL_MONOGRAMS[props.provider]}
  </span>
);

export default GuardrailMark;
