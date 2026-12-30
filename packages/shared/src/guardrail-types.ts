import type { DecisionAnswer } from './decisions';

/**
 * Services from the market that an account can connect and use as steps of a
 * key's workflow: guardrails (data protection, content and policy, prompt
 * injection) and decision models. The types of the catalogue every surface
 * reads: the Guardrails and Decision models pages, the workflow editor and
 * the backend clients.
 */

/** What a service is for. A service can serve several; the first one is where it is listed. */
export const GUARDRAIL_CATEGORY_IDS = [
  'data_protection',
  'content_policy',
  'prompt_injection',
  'decision',
] as const;
export type GuardrailCategory = (typeof GUARDRAIL_CATEGORY_IDS)[number];

export interface GuardrailCategoryDef {
  id: GuardrailCategory;
  label: string;
  /** One line: the question this kind of service answers. */
  description: string;
}

export const GUARDRAIL_CATEGORIES: readonly GuardrailCategoryDef[] = [
  {
    id: 'data_protection',
    label: 'Data protection',
    description: 'Find personal data and secrets, then mask, remove or block them.',
  },
  {
    id: 'content_policy',
    label: 'Content and policy',
    description: 'Block denied topics, harmful content and what breaks your own rules.',
  },
  {
    id: 'prompt_injection',
    label: 'Prompt injection',
    description: 'Catch attempts to override instructions, in a message or in a document.',
  },
  {
    id: 'decision',
    label: 'Decision models',
    description: 'Answer a question with a probability: yes or no, or one option among several.',
  },
];

export const GUARDRAIL_PROVIDER_IDS = [
  'llama_guard',
  'gpt_oss_safeguard',
  'presidio',
  'lakera_guard',
  'bedrock_guardrails',
  'openai_moderation',
  'azure_content_safety',
  'prompt_guard',
  'azure_prompt_shields',
  'vercel_ai_gateway',
  'openai_decisions',
  'gemini_decisions',
  'typesafe_jev',
  'compatible_decisions',
] as const;
export type GuardrailProviderId = (typeof GUARDRAIL_PROVIDER_IDS)[number];

/** The decision model services: they answer a step's question instead of checking a text. */
export const DECISION_PROVIDER_IDS = [
  'vercel_ai_gateway',
  'openai_decisions',
  'gemini_decisions',
  'typesafe_jev',
  'compatible_decisions',
] as const satisfies readonly GuardrailProviderId[];
export type DecisionProviderId = (typeof DECISION_PROVIDER_IDS)[number];

/** The guardrails: every service that checks a text. */
export type GuardrailCheckProviderId = Exclude<GuardrailProviderId, DecisionProviderId>;
export const GUARDRAIL_CHECK_PROVIDER_IDS: readonly GuardrailCheckProviderId[] =
  GUARDRAIL_PROVIDER_IDS.filter(
    (id): id is GuardrailCheckProviderId =>
      !(DECISION_PROVIDER_IDS as readonly string[]).includes(id),
  );

/**
 * What a service answers:
 *  - `verdict`: the text is flagged or not, with the categories it broke;
 *  - `entities`: the sensitive values found in the text, which can be masked;
 *  - `decision`: typed answers with probabilities, to a question a step asks.
 */
export type GuardrailReturns = 'verdict' | 'entities' | 'decision';

/** Where the guardrail runs. */
export type GuardrailHosting = 'open_model' | 'self_hosted' | 'api' | 'cloud';

export const GUARDRAIL_HOSTING_LABELS: Record<GuardrailHosting, string> = {
  open_model: 'Open model',
  self_hosted: 'Self-hosted',
  api: 'Hosted API',
  cloud: 'Cloud service',
};

export type GuardrailFieldKind = 'text' | 'url' | 'textarea';

/** One setting of a connection. Settings are not secret; the API key is apart. */
export interface GuardrailField {
  key: string;
  label: string;
  kind: GuardrailFieldKind;
  required: boolean;
  placeholder?: string;
  help?: string;
  /** Value a new connection starts with. */
  initial?: string;
  /** Known values, offered as suggestions. Any other value is accepted. */
  options?: readonly string[];
}

export type GuardrailApiKeyNeed = 'required' | 'optional' | 'none';

export interface GuardrailProviderDef {
  id: GuardrailProviderId;
  name: string;
  vendor: string;
  /** One line: what it is for. */
  tagline: string;
  /** What it looks for, as short labels. */
  detects: string[];
  /** What it is for. The first category is the one it is listed under. */
  categories: readonly GuardrailCategory[];
  hosting: GuardrailHosting;
  returns: GuardrailReturns;
  apiKey: GuardrailApiKeyNeed;
  apiKeyLabel: string;
  fields: GuardrailField[];
  docsUrl: string;
}

/** A guardrail an account connected, as the API returns it. The key never leaves the server. */
export interface GuardrailConnection {
  id: string;
  provider: GuardrailProviderId;
  name: string;
  settings: Record<string, string>;
  has_api_key: boolean;
  /** Names of the keys whose saved workflow has a step that calls this connection. */
  used_by: string[];
  created_at: string;
  updated_at: string;
}

export interface GuardrailConnectionInput {
  provider: GuardrailProviderId;
  name: string;
  settings: Record<string, string>;
  /** Omitted on an update: the stored key is kept. */
  api_key?: string;
}

/** A sensitive value a guardrail found, with the type its provider gave it. */
export interface GuardrailEntity {
  value: string;
  type: string;
}

/** What one check of a guardrail answered. */
export interface GuardrailCheckResult {
  flagged: boolean;
  /** What it was flagged for, in the provider's words. */
  categories: string[];
  /** Only for guardrails that return entities. */
  entities: GuardrailEntity[];
}

/** Answer of `POST /api/v1/guardrails/:id/test`. */
export interface GuardrailTestResult {
  ok: boolean;
  duration_ms: number;
  /** What a guardrail answered. Null for a decision model. */
  result: GuardrailCheckResult | null;
  /** What a decision model answered to the test question. Null for a guardrail. */
  answer: DecisionAnswer | null;
  /** Why the check could not run, when `ok` is false. */
  error: string | null;
}

export const GUARDRAIL_LIMITS = {
  name: 60,
  setting: 4000,
  testText: 8000,
  testQuestion: 500,
  perTenant: 50,
} as const;
