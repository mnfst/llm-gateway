import { stripVendorPrefix } from '../common/constants/openai-models';
import { getBedrockInferenceProfileBaseModelId } from './bedrock-region';
import { hasFunctionTools } from './function-tools';

/** A Manifest API that a model serves on Bedrock Runtime. */
export type BedrockRuntimeApi = 'chat_completions' | 'responses';

/** A model with documented Runtime API support and live Bedrock verification. */
export interface BedrockRuntimeCapabilities {
  /** Exact base model ID. Lookups are case-sensitive. */
  modelId: string;
  /** Restrict this model to the listed CRIS scopes when set. */
  inferenceProfileScopes?: readonly string[];
  /**
   * Every entry must list both APIs: Manifest keeps the agent's API on Runtime,
   * except for the chat requests `bedrockRuntimeChatNeedsResponses` sends to
   * Responses.
   */
  apis: readonly BedrockRuntimeApi[];
  /**
   * Chat Completions output cap the model accepts. The GPT models reject
   * `max_tokens`; other `max_completion_tokens` entries follow their model card.
   */
  chatTokenParameter: 'max_tokens' | 'max_completion_tokens';
  /**
   * Rejects reasoning effort `none`. The chat path never sends it, and a Chat
   * Completions request with function tools goes to Runtime Responses
   * (`bedrockRuntimeChatNeedsResponses`) unless `chatAcceptsToolsWithReasoning`.
   */
  rejectsReasoningNone?: true;
  /**
   * Chat Completions `reasoning_effort` values a non-GPT model accepts. Manifest
   * forwards the caller's effort when it is listed and drops it otherwise, so the
   * model falls back to its default instead of answering 400.
   */
  chatReasoningEfforts?: readonly string[];
  /**
   * Runtime Chat Completions takes function tools next to a reasoning effort,
   * unlike the GPT profiles (mnfst/llm-gateway#3107), so chat requests with
   * tools stay on Chat Completions.
   */
  chatAcceptsToolsWithReasoning?: true;
  /** AWS model card listing the model's Runtime APIs. */
  sourceUrl: string;
  /** Date the profile status or inference behavior was checked live with Bedrock. */
  verifiedAt: string;
}

const AWS_MODEL_CARDS = 'https://docs.aws.amazon.com/bedrock/latest/userguide';
const VERIFIED_AT = '2026-09-28';
const CHAT_AND_RESPONSES: readonly BedrockRuntimeApi[] = ['chat_completions', 'responses'];

export const BEDROCK_RUNTIME_CAPABILITY_CATALOG: readonly BedrockRuntimeCapabilities[] = [
  {
    modelId: 'moonshotai.kimi-k3',
    apis: CHAT_AND_RESPONSES,
    chatTokenParameter: 'max_tokens',
    sourceUrl: `${AWS_MODEL_CARDS}/model-card-moonshot-ai-kimi-k3.html`,
    verifiedAt: VERIFIED_AT,
  },
  // The model card lists Runtime Chat Completions and Responses (no Mantle) and
  // only the US and Global profiles. Reasoning is always on (effort low, high or
  // max). GetInferenceProfile returned ACTIVE for the Global profile; the test
  // account got 403 entitlement on both APIs (an unknown ID gets 400).
  {
    modelId: 'zai.glm-5.4',
    inferenceProfileScopes: ['us', 'global'],
    apis: CHAT_AND_RESPONSES,
    chatTokenParameter: 'max_tokens',
    chatReasoningEfforts: ['low', 'high', 'max'],
    sourceUrl: `${AWS_MODEL_CARDS}/model-card-zai-glm-5-4.html`,
    verifiedAt: '2026-12-26',
  },
  {
    modelId: 'openai.gpt-6-astra',
    apis: CHAT_AND_RESPONSES,
    chatTokenParameter: 'max_completion_tokens',
    rejectsReasoningNone: true,
    sourceUrl: `${AWS_MODEL_CARDS}/model-card-openai-gpt-6-astra.html`,
    verifiedAt: VERIFIED_AT,
  },
  {
    modelId: 'openai.gpt-6-sol',
    apis: CHAT_AND_RESPONSES,
    chatTokenParameter: 'max_completion_tokens',
    sourceUrl: `${AWS_MODEL_CARDS}/model-card-openai-gpt-6-sol.html`,
    verifiedAt: VERIFIED_AT,
  },
  {
    modelId: 'openai.gpt-6.1-sol',
    inferenceProfileScopes: ['us', 'global'],
    apis: CHAT_AND_RESPONSES,
    chatTokenParameter: 'max_completion_tokens',
    rejectsReasoningNone: true,
    sourceUrl: `${AWS_MODEL_CARDS}/model-card-openai-gpt-6-1-sol.html`,
    verifiedAt: '2026-11-05',
  },
  // The AWS model cards list both APIs and the US and Global profiles.
  // GetInferenceProfile returned ACTIVE for all six profiles.
  {
    modelId: 'openai.gpt-6.1-terra',
    inferenceProfileScopes: ['us', 'global'],
    apis: CHAT_AND_RESPONSES,
    chatTokenParameter: 'max_completion_tokens',
    sourceUrl: `${AWS_MODEL_CARDS}/model-card-openai-gpt-6-1-terra.html`,
    verifiedAt: '2026-11-24',
  },
  {
    modelId: 'openai.gpt-6.2-sol',
    inferenceProfileScopes: ['us', 'global'],
    apis: CHAT_AND_RESPONSES,
    chatTokenParameter: 'max_completion_tokens',
    rejectsReasoningNone: true,
    sourceUrl: `${AWS_MODEL_CARDS}/model-card-openai-gpt-6-2-sol.html`,
    verifiedAt: '2026-11-24',
  },
  {
    modelId: 'openai.gpt-6.2-astra',
    inferenceProfileScopes: ['us', 'global'],
    apis: CHAT_AND_RESPONSES,
    chatTokenParameter: 'max_completion_tokens',
    rejectsReasoningNone: true,
    sourceUrl: `${AWS_MODEL_CARDS}/model-card-openai-gpt-6-2-astra.html`,
    verifiedAt: '2026-11-24',
  },
  {
    modelId: 'openai.gpt-6-luna',
    apis: CHAT_AND_RESPONSES,
    chatTokenParameter: 'max_completion_tokens',
    sourceUrl: `${AWS_MODEL_CARDS}/model-card-openai-gpt-6-luna.html`,
    verifiedAt: VERIFIED_AT,
  },
  {
    modelId: 'openai.gpt-5.6-luna',
    apis: CHAT_AND_RESPONSES,
    chatTokenParameter: 'max_completion_tokens',
    sourceUrl: `${AWS_MODEL_CARDS}/model-card-openai-gpt-56-luna.html`,
    verifiedAt: VERIFIED_AT,
  },
  // Both APIs, the US and Global profiles only (AWS model card). Checked live on
  // global.amazon.ergo-1.0 (eu-north-1): Runtime Chat Completions returns 200
  // with function tools and no effort or effort `low`, and 400 for effort `none`
  // ("Supported values are: 'low', 'medium', 'high', 'xhigh', and 'max'").
  {
    modelId: 'amazon.ergo-1.0',
    inferenceProfileScopes: ['us', 'global'],
    apis: CHAT_AND_RESPONSES,
    chatTokenParameter: 'max_completion_tokens',
    rejectsReasoningNone: true,
    chatAcceptsToolsWithReasoning: true,
    sourceUrl: `${AWS_MODEL_CARDS}/model-card-amazon-ergo-1-0.html`,
    verifiedAt: '2026-12-22',
  },
];

const CATALOG_BY_MODEL_ID = new Map(
  BEDROCK_RUNTIME_CAPABILITY_CATALOG.map((entry) => [entry.modelId, entry]),
);

/**
 * Claude base models checked live on the Runtime `/anthropic/v1/messages`
 * endpoint. Bedrock does not publish which models it serves there (older
 * Sonnet 4.x and Opus 4.1-4.6 reject it with 404), so each entry is verified
 * before it is added.
 *
 * Fable 5 / 5.1 are served here through their cross-Region inference profiles
 * (200 verified on the `us.` and `global.` profiles, 2026-11-03), but only when
 * the account's Bedrock data retention mode for the Region is `aws_review` (or
 * the legacy `provider_data_share`); otherwise Runtime answers 400
 * ValidationException. `aws_review` retains prompts and completions within AWS
 * for up to 30 days and lets AWS review them. It is the account owner's choice,
 * set per Region on the Bedrock control plane:
 * https://docs.aws.amazon.com/bedrock/latest/userguide/data-retention.html
 */
export const BEDROCK_RUNTIME_CLAUDE_MESSAGES_MODELS: readonly {
  modelId: string;
  verifiedAt: string;
}[] = [
  { modelId: 'anthropic.claude-sonnet-5', verifiedAt: '2026-10-01' },
  { modelId: 'anthropic.claude-sonnet-5-5', verifiedAt: '2026-10-01' },
  { modelId: 'anthropic.claude-opus-4-7', verifiedAt: '2026-10-01' },
  { modelId: 'anthropic.claude-opus-4-8', verifiedAt: '2026-10-01' },
  { modelId: 'anthropic.claude-opus-5', verifiedAt: '2026-10-01' },
  { modelId: 'anthropic.claude-opus-5-5', verifiedAt: '2026-10-01' },
  { modelId: 'anthropic.claude-haiku-4-5-20251001-v1:0', verifiedAt: '2026-10-01' },
  // AWS lists the us./global. CRIS profiles, and Runtime Messages recognises the
  // ID (403 entitlement, not the 400 an unknown ID gets). Not yet a 200.
  { modelId: 'anthropic.claude-haiku-5-5', verifiedAt: '2026-10-09' },
  // Needs data retention aws_review; see above.
  { modelId: 'anthropic.claude-fable-5', verifiedAt: '2026-11-03' },
  { modelId: 'anthropic.claude-fable-5-1', verifiedAt: '2026-11-03' },
  // The model cards list Runtime Messages and the us./global. profiles, and
  // Runtime Messages recognises the IDs (403 entitlement, not 400). Not yet a 200.
  { modelId: 'anthropic.claude-opus-5-6', verifiedAt: '2026-12-26' },
  { modelId: 'anthropic.claude-sonnet-5-6', verifiedAt: '2026-12-26' },
];

const CLAUDE_MESSAGES_MODEL_IDS = new Set(
  BEDROCK_RUNTIME_CLAUDE_MESSAGES_MODELS.map((entry) => entry.modelId),
);

const MANIFEST_ENDPOINT_BY_API: Record<BedrockRuntimeApi, string> = {
  chat_completions: '/v1/chat/completions',
  responses: '/v1/responses',
};

/** Manifest endpoints that serve a Claude profile through Runtime Messages. */
const CLAUDE_PROFILE_ENDPOINTS: readonly string[] = ['/v1/chat/completions', '/v1/messages'];

/**
 * Runtime capabilities of a CRIS profile whose base model is in the catalog.
 * Null for anything else, including base model IDs, which Mantle serves.
 */
export function getBedrockRuntimeCapabilities(model: string): BedrockRuntimeCapabilities | null {
  const baseModelId = getBedrockInferenceProfileBaseModelId(model);
  if (baseModelId === null) return null;
  const capabilities = CATALOG_BY_MODEL_ID.get(baseModelId);
  if (capabilities?.inferenceProfileScopes) {
    const [scope] = stripVendorPrefix(model).split('.', 1);
    if (!capabilities.inferenceProfileScopes.includes(scope)) return null;
  }
  return capabilities ?? null;
}

/**
 * True when a Chat Completions request for a catalogued `max_completion_tokens`
 * profile must go to Runtime Responses. On the GPT profiles, Runtime Chat
 * Completions rejects function tools next to any reasoning effort but `none`
 * (mnfst/llm-gateway#3107), so models that reject effort `none` always go there
 * with function tools. Models flagged `chatAcceptsToolsWithReasoning` never do. `max_completion_tokens` is the same test the chat path
 * uses for #3075, on purpose: both fixes cover exactly the same models.
 */
export function bedrockRuntimeChatNeedsResponses(
  model: string,
  body: Record<string, unknown>,
): boolean {
  const capabilities = getBedrockRuntimeCapabilities(model);
  if (capabilities?.chatTokenParameter !== 'max_completion_tokens') return false;
  if (capabilities.chatAcceptsToolsWithReasoning) return false;
  if (!hasFunctionTools(body.tools)) return false;
  if (capabilities.rejectsReasoningNone) return true;
  return typeof body.reasoning_effort === 'string' && body.reasoning_effort !== 'none';
}

/**
 * True when a Bedrock Runtime profile lists this Chat Completions reasoning
 * effort among the values it accepts (`chatReasoningEfforts`).
 */
export function bedrockRuntimeAcceptsChatEffort(model: string, effort: unknown): boolean {
  if (typeof effort !== 'string') return false;
  return getBedrockRuntimeCapabilities(model)?.chatReasoningEfforts?.includes(effort) ?? false;
}

/**
 * True for a CRIS profile whose base model is a verified Runtime Messages
 * Claude model. Base model IDs return false: Mantle serves those.
 */
export function isBedrockRuntimeClaudeProfile(model: string): boolean {
  const baseModelId = getBedrockInferenceProfileBaseModelId(model);
  return baseModelId !== null && CLAUDE_MESSAGES_MODEL_IDS.has(baseModelId);
}

/**
 * Manifest endpoints that serve a catalogued or Claude CRIS profile, for model
 * discovery.
 */
export function getBedrockRuntimeSupportedEndpoints(model: string): string[] {
  if (isBedrockRuntimeClaudeProfile(model)) return [...CLAUDE_PROFILE_ENDPOINTS];
  return (
    getBedrockRuntimeCapabilities(model)?.apis.map((api) => MANIFEST_ENDPOINT_BY_API[api]) ?? []
  );
}
