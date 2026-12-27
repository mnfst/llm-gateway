import { PLATFORM_LABELS, PLATFORM_SETUP_SNIPPETS, type AgentPlatform } from 'manifest-shared';

/** The sentence every Connect a platform block shows above the two values. */
export const ANY_PLATFORM_SENTENCE = 'Any OpenAI-compatible platform works with these two values.';

const DOCS_URL = 'https://manifest.build/llm-gateway/docs';

/**
 * What to do with a platform's snippet (PLATFORM_SETUP_SNIPPETS). A snippet that
 * already says where it goes, in its own comments, needs no line here.
 */
const SNIPPET_INTRO: Readonly<Record<string, string>> = {
  openclaw: 'Run these commands:',
  'claude-code': 'Merge this into ~/.claude/settings.json, then restart Claude Code:',
  nanobot:
    'Merge this into ~/.nanobot/config.json. Update the existing agents.defaults values, then add the custom provider:',
};

/** Platforms where one config serves an agent and the sub-agents it starts. */
const SHARED_WITH_SUB_AGENTS: ReadonlySet<string> = new Set(['openclaw', 'hermes']);

const MAIN_AGENT_ONLY =
  'Set this up once, on the main agent only. Its sub-agents use the same connection, and running the setup again with another key replaces the first one.';

/**
 * The text "Copy instructions" puts on the clipboard, written for an AI agent
 * to act on: what the gateway is, the two values, how to authenticate, the
 * endpoints, the model to ask for, then the platform's own setup snippet when
 * Manifest has one (PLATFORM_SETUP_SNIPPETS), filled in with the same values.
 * A platform without a snippet, or an unknown one, gets the general text only.
 */
export function agentInstructions(
  baseUrl: string,
  apiKey: string,
  platform?: string | null,
): string {
  const lines = [
    'Use this Manifest LLM gateway for model inference.',
    '',
    `Gateway URL: ${baseUrl}`,
    `API key: ${apiKey}`,
    'Model: auto',
    '',
    `Manifest is a gateway that exposes OpenAI and Anthropic compatible APIs. Send the API key as a Bearer token (Authorization: Bearer ${apiKey}) to:`,
    `- POST ${baseUrl}/chat/completions (OpenAI Chat Completions)`,
    `- POST ${baseUrl}/responses (OpenAI Responses)`,
    `- POST ${baseUrl}/messages (Anthropic Messages)`,
    `- GET ${baseUrl}/models (models this key can use)`,
    '',
    'Set the model to "auto". Manifest then sends each request to the model configured for this key.',
    `An Anthropic SDK adds /v1 itself: give it ${baseUrl.replace(/\/v1\/?$/, '')} as its base URL.`,
  ];
  const snippet =
    platform && Object.hasOwn(PLATFORM_SETUP_SNIPPETS, platform)
      ? PLATFORM_SETUP_SNIPPETS[platform]!(baseUrl, apiKey)
      : null;
  if (snippet) {
    const name = PLATFORM_LABELS[platform as AgentPlatform] ?? platform;
    const intro = Object.hasOwn(SNIPPET_INTRO, platform!) ? ` ${SNIPPET_INTRO[platform!]}` : '';
    lines.push('', `To set up ${name}:${intro}`, snippet);
  }
  if (platform && SHARED_WITH_SUB_AGENTS.has(platform)) lines.push('', MAIN_AGENT_ONLY);
  lines.push(
    '',
    'After the setup, send one short request to check the connection.',
    `Docs: ${DOCS_URL}`,
  );
  return lines.join('\n');
}
