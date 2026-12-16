import { MAX_LABELS_PER_KEY } from './labels';

export const AGENT_CATEGORIES = ['personal', 'automation', 'app', 'coding'] as const;
export type AgentCategory = (typeof AGENT_CATEGORIES)[number];

export const AGENT_PLATFORMS = [
  'openclaw',
  'hermes',
  'nanobot',
  'craft',
  'n8n',
  'claude-code',
  'opencode',
  'codex',
  'openai-sdk',
  'anthropic-sdk',
  'vercel-ai-sdk',
  'langchain',
  'curl',
  'other',
] as const;
export type AgentPlatform = (typeof AGENT_PLATFORMS)[number];

const AGENT_PLATFORM_SET = new Set<string>(AGENT_PLATFORMS);

/** Coerce persisted or untrusted platform values to the closed public enum. */
export function coerceAgentPlatform(value: string | null | undefined): AgentPlatform {
  return value && AGENT_PLATFORM_SET.has(value) ? (value as AgentPlatform) : 'other';
}

export const CATEGORY_LABELS: Readonly<Record<AgentCategory, string>> = {
  personal: 'AI agent',
  automation: 'Automation',
  app: 'App AI SDK',
  coding: 'Coding Assistant',
};

/**
 * Which proxy surface a platform's NATIVE traffic speaks. Single source of
 * truth for anything that impersonates or reasons about platform traffic
 * (CLI `routing test`, Wingman profiles, docs). Adding a platform above
 * without a surface here is a type error — the mapping can never go stale.
 */
export const API_SURFACES = ['chat_completions', 'messages', 'responses'] as const;
export type ApiSurface = (typeof API_SURFACES)[number];

export const PLATFORM_API_SURFACES: Readonly<Record<AgentPlatform, ApiSurface>> = {
  openclaw: 'chat_completions',
  hermes: 'chat_completions',
  nanobot: 'chat_completions',
  craft: 'chat_completions',
  n8n: 'chat_completions',
  'claude-code': 'messages',
  opencode: 'chat_completions',
  codex: 'responses',
  'openai-sdk': 'chat_completions',
  'anthropic-sdk': 'messages',
  'vercel-ai-sdk': 'chat_completions',
  langchain: 'chat_completions',
  curl: 'chat_completions',
  other: 'chat_completions',
};

export const PLATFORM_LABELS: Readonly<Record<AgentPlatform, string>> = {
  openclaw: 'OpenClaw',
  hermes: 'Hermes Agent',
  nanobot: 'Nanobot',
  craft: 'Craft Agent',
  n8n: 'n8n',
  'claude-code': 'Claude Code',
  opencode: 'OpenCode',
  codex: 'Codex',
  'openai-sdk': 'OpenAI SDK',
  'anthropic-sdk': 'Anthropic SDK',
  'vercel-ai-sdk': 'Vercel AI SDK',
  langchain: 'LangChain',
  curl: 'cURL',
  other: 'Other',
};

export const PLATFORMS_BY_CATEGORY: Readonly<Record<AgentCategory, readonly AgentPlatform[]>> = {
  personal: ['openclaw', 'hermes', 'nanobot', 'craft', 'other'],
  automation: ['n8n', 'other'],
  app: ['openai-sdk', 'anthropic-sdk', 'vercel-ai-sdk', 'langchain', 'other'],
  coding: ['claude-code', 'opencode', 'codex', 'other'],
};

export const PLATFORM_ICONS: Readonly<Partial<Record<AgentPlatform, string>>> = {
  openclaw: '/icons/openclaw.svg',
  hermes: '/icons/hermes.svg',
  nanobot: '/icons/nanobot.png',
  craft: '/icons/craft.png',
  n8n: '/icons/n8n.svg',
  'claude-code': '/icons/providers/claude-code.svg',
  opencode: '/icons/providers/opencode.svg',
  codex: '/icons/providers/codex.svg',
  'openai-sdk': '/icons/providers/openai.svg',
  'anthropic-sdk': '/icons/providers/anthropic.svg',
  'vercel-ai-sdk': '/icons/vercel.svg',
  langchain: '/icons/langchain.svg',
  other: '/icons/other.svg',
};

export function platformIcon(
  platform: string | null | undefined,
  category: string | null | undefined,
): string | undefined {
  if (!platform) return undefined;
  if (platform === 'other') {
    return category === 'personal' ? '/icons/other-agent.svg' : '/icons/other.svg';
  }
  // Object.hasOwn so a hostile string like "__proto__" or "constructor" can't
  // resolve to a value on Object.prototype.
  if (!Object.hasOwn(PLATFORM_ICONS, platform)) return undefined;
  return PLATFORM_ICONS[platform as AgentPlatform];
}

/**
 * The label a key gets when a tool is picked for it (C11): `tool: <platform>`.
 * Spec 01 turns the former required "type" into this label.
 */
export const TOOL_LABEL_NAME = 'tool';

/**
 * A key's labels with the tool label of `platform`. Without a platform the
 * labels are returned as they are. A label map that already names a tool keeps
 * it unless `replace` is set: a create keeps the tool the caller typed, and a
 * tool change on an existing key moves the label to the new tool.
 */
export function withToolLabel(
  labels: Readonly<Record<string, string>>,
  platform: string | null | undefined,
  replace = false,
): Record<string, string> {
  if (!platform) return { ...labels };
  if (!replace && Object.hasOwn(labels, TOOL_LABEL_NAME)) return { ...labels };
  return { ...labels, [TOOL_LABEL_NAME]: platform };
}

/** The sentence a key gets when its tool label would be an 11th label (LEAD-D22). */
export function toolLabelSkippedNotice(platform: string): string {
  return `The key already holds ${MAX_LABELS_PER_KEY} labels, so it does not get the label tool: ${platform}.`;
}

/**
 * {@link withToolLabel}, except that a key already full of labels keeps its
 * tool without the label (LEAD-D22, as migration 1803700000000 does). The
 * notice says so in one sentence, and is null when nothing was skipped.
 */
export function applyToolLabel(
  labels: Readonly<Record<string, string>>,
  platform: string | null | undefined,
  replace = false,
): { labels: Record<string, string>; notice: string | null } {
  const next = withToolLabel(labels, platform, replace);
  const added = !Object.hasOwn(labels, TOOL_LABEL_NAME) && Object.hasOwn(next, TOOL_LABEL_NAME);
  if (added && Object.keys(labels).length >= MAX_LABELS_PER_KEY) {
    return { labels: { ...labels }, notice: toolLabelSkippedNotice(platform as string) };
  }
  return { labels: next, notice: null };
}

/**
 * The tool a key's labels name (S9-D6): the value of tool: when it is a known
 * platform id, else null. An unknown value is only a label.
 */
export function platformFromToolLabel(
  labels: Readonly<Record<string, string>> | null | undefined,
): AgentPlatform | null {
  if (!labels || !Object.hasOwn(labels, TOOL_LABEL_NAME)) return null;
  const value = labels[TOOL_LABEL_NAME];
  return value && AGENT_PLATFORM_SET.has(value) ? (value as AgentPlatform) : null;
}

/**
 * The category a tool belongs to, for keys that pick a tool without a
 * category: the first category that lists it. cURL sits in no category list
 * and is a toolkit, so it reads as an app SDK. Unknown values return null.
 */
export function categoryForPlatform(platform: string | null | undefined): AgentCategory | null {
  if (!platform || !AGENT_PLATFORM_SET.has(platform)) return null;
  for (const category of AGENT_CATEGORIES) {
    if ((PLATFORMS_BY_CATEGORY[category] as readonly string[]).includes(platform)) return category;
  }
  return 'app';
}
