import { PLATFORM_LABELS, PLATFORM_SETUP_SNIPPETS, type AgentPlatform } from 'manifest-shared';

/** The sentence every Connect a platform block shows above the two values. */
export const ANY_PLATFORM_SENTENCE = 'Any OpenAI-compatible platform works with these two values.';

/**
 * The text "Copy instructions for my agent" puts on the clipboard: the proxy
 * address and the secret, then the platform's own setup snippet when Manifest has
 * one for it (PLATFORM_SETUP_SNIPPETS), filled in with the same two values.
 */
export function agentInstructions(
  baseUrl: string,
  apiKey: string,
  platform?: string | null,
): string {
  const lines = [
    'Route your LLM calls through Manifest. It speaks the OpenAI API.',
    `Base URL: ${baseUrl}`,
    `API key: ${apiKey}`,
    'Model: auto',
  ];
  const snippet =
    platform && Object.hasOwn(PLATFORM_SETUP_SNIPPETS, platform)
      ? PLATFORM_SETUP_SNIPPETS[platform]!(baseUrl, apiKey)
      : null;
  if (snippet) {
    const name = PLATFORM_LABELS[platform as AgentPlatform] ?? platform;
    lines.push('', `For ${name}:`, snippet);
  }
  return lines.join('\n');
}
