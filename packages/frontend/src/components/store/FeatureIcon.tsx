import type { Component } from 'solid-js';
import type { MODEL_OUTPUTS, ModelFeature } from 'manifest-shared';
import { CAPABILITY_ICONS } from '../ModelCapabilityBadges.jsx';

const REASONING =
  '<svg xmlns="http://www.w3.org/2000/svg" width="12" height="12" fill="currentColor" viewBox="0 0 24 24"><path d="M9 21h6v-2H9zm3-19C8.14 2 5 5.14 5 9c0 2.38 1.19 4.47 3 5.74V17c0 .55.45 1 1 1h6c.55 0 1-.45 1-1v-2.26c1.81-1.27 3-3.36 3-5.74 0-3.86-3.14-7-7-7m2.85 11.1-.85.6V16h-4v-2.3l-.85-.6A5 5 0 0 1 7 9c0-2.76 2.24-5 5-5s5 2.24 5 5c0 1.63-.8 3.16-2.15 4.1"/></svg>';

/** The icon of each feature of a model, the ones the routing pages already show. */
export const FEATURE_ICONS: Record<ModelFeature, string> = {
  reasoning: REASONING,
  tools: CAPABILITY_ICONS.tools,
  vision: CAPABILITY_ICONS.image,
  audio: CAPABILITY_ICONS.audio,
  video: CAPABILITY_ICONS.video,
};

/** The icon of each thing a model returns. */
export const OUTPUT_ICONS: Record<(typeof MODEL_OUTPUTS)[number], string> = {
  text: CAPABILITY_ICONS.text,
  image: CAPABILITY_ICONS.image,
  audio: CAPABILITY_ICONS.audio,
  video: CAPABILITY_ICONS.video,
};

/** A small icon that stands beside a label, or alone with the label as its name. */
const FeatureIcon: Component<{ svg: string; label?: string }> = (props) => (
  <span
    class="feature-icon"
    role={props.label ? 'img' : undefined}
    aria-label={props.label}
    aria-hidden={props.label ? undefined : 'true'}
    title={props.label}
    innerHTML={props.svg}
  />
);

export default FeatureIcon;
