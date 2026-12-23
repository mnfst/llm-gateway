const CUSTOM_PROVIDER_PREFIX = /^custom:[^/]+\//;

/**
 * Hover text for a model name the UI may truncate with an ellipsis: the full
 * label, followed by the model id when the label does not already show it
 * (display names such as "Claude Sonnet 4.5" hide long ids like Bedrock's
 * `us.anthropic.claude-sonnet-4-5-20250929-v1:0`). The internal
 * `custom:<uuid>/` prefix of custom-provider models is dropped.
 */
export function modelNameTitle(label: string, modelId: string): string {
  const id = modelId.replace(CUSTOM_PROVIDER_PREFIX, '');
  return label.includes(id) ? label : `${label} (${id})`;
}
