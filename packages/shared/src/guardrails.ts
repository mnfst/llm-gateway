/**
 * Guardrails from the market that an account can connect and use as steps of
 * a key's workflow. The catalogue is the single list every surface reads: the
 * Guardrails page, the workflow editor and the backend clients.
 */

export const GUARDRAIL_PROVIDER_IDS = [
  'llama_guard',
  'gpt_oss_safeguard',
  'presidio',
  'lakera_guard',
  'bedrock_guardrails',
] as const;
export type GuardrailProviderId = (typeof GUARDRAIL_PROVIDER_IDS)[number];

/**
 * What a guardrail answers:
 *  - `verdict`: the text is flagged or not, with the categories it broke;
 *  - `entities`: the sensitive values found in the text, which can be masked.
 */
export type GuardrailReturns = 'verdict' | 'entities';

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
  hosting: GuardrailHosting;
  returns: GuardrailReturns;
  apiKey: GuardrailApiKeyNeed;
  apiKeyLabel: string;
  fields: GuardrailField[];
  docsUrl: string;
}

const OPENAI_COMPATIBLE_URL: GuardrailField = {
  key: 'baseUrl',
  label: 'Endpoint',
  kind: 'url',
  required: true,
  placeholder: 'https://api.groq.com/openai/v1',
  help: 'Any OpenAI-compatible endpoint that serves the model: Groq, OpenRouter, Together, Ollama (http://localhost:11434/v1)…',
};

export const GUARDRAIL_PROVIDERS: readonly GuardrailProviderDef[] = [
  {
    id: 'llama_guard',
    name: 'Llama Guard',
    vendor: 'Meta',
    tagline: 'Open safety model: flags harmful requests and answers in 14 hazard categories.',
    detects: ['Violence', 'Hate', 'Self-harm', 'Sexual content', 'Criminal advice'],
    hosting: 'open_model',
    returns: 'verdict',
    apiKey: 'optional',
    apiKeyLabel: 'API key of the endpoint',
    fields: [
      { ...OPENAI_COMPATIBLE_URL, initial: 'https://api.groq.com/openai/v1' },
      {
        key: 'model',
        label: 'Model',
        kind: 'text',
        required: true,
        initial: 'meta-llama/llama-guard-4-12b',
        help: 'The id the endpoint gives the model, for example llama-guard3 on Ollama.',
      },
    ],
    docsUrl: 'https://www.llama.com/docs/model-cards-and-prompt-formats/llama-guard-4/',
  },
  {
    id: 'gpt_oss_safeguard',
    name: 'gpt-oss-safeguard',
    vendor: 'OpenAI',
    tagline: 'Open reasoning model that applies a policy you write: denied topics, house rules.',
    detects: ['Your own policy', 'Denied topics'],
    hosting: 'open_model',
    returns: 'verdict',
    apiKey: 'optional',
    apiKeyLabel: 'API key of the endpoint',
    fields: [
      { ...OPENAI_COMPATIBLE_URL, initial: 'https://api.groq.com/openai/v1' },
      {
        key: 'model',
        label: 'Model',
        kind: 'text',
        required: true,
        initial: 'openai/gpt-oss-safeguard-20b',
      },
      {
        key: 'policy',
        label: 'Policy',
        kind: 'textarea',
        required: true,
        placeholder:
          'Content that asks for legal, medical or financial advice violates the policy.\nGeneral education about these topics does not.',
        help: 'Say in plain words what is not allowed. The model flags what breaks it.',
      },
    ],
    docsUrl: 'https://openai.com/index/introducing-gpt-oss-safeguard/',
  },
  {
    id: 'presidio',
    name: 'Presidio',
    vendor: 'Microsoft',
    tagline: 'Open-source detection of personal data, run on your own servers.',
    detects: ['Names', 'Emails', 'Phones', 'Cards', 'Bank accounts', 'Locations'],
    hosting: 'self_hosted',
    returns: 'entities',
    apiKey: 'none',
    apiKeyLabel: '',
    fields: [
      {
        key: 'baseUrl',
        label: 'Analyzer URL',
        kind: 'url',
        required: true,
        placeholder: 'http://localhost:5002',
        help: 'The address of your presidio-analyzer service.',
      },
      { key: 'language', label: 'Language', kind: 'text', required: false, initial: 'en' },
      {
        key: 'scoreThreshold',
        label: 'Minimum confidence',
        kind: 'text',
        required: false,
        initial: '0.5',
        help: 'From 0 to 1. A value found with less confidence is ignored.',
      },
    ],
    docsUrl: 'https://microsoft.github.io/presidio/',
  },
  {
    id: 'lakera_guard',
    name: 'Lakera Guard',
    vendor: 'Lakera',
    tagline: 'Hosted API that catches prompt injections and jailbreak attempts.',
    detects: ['Prompt injection', 'Jailbreaks', 'Data leakage'],
    hosting: 'api',
    returns: 'verdict',
    apiKey: 'required',
    apiKeyLabel: 'Lakera API key',
    fields: [
      {
        key: 'projectId',
        label: 'Project ID',
        kind: 'text',
        required: false,
        placeholder: 'project-1234567890',
        help: 'Applies the policy of that Lakera project. Empty: the default policy.',
      },
      {
        key: 'region',
        label: 'Region',
        kind: 'text',
        required: false,
        placeholder: 'eu',
        help: 'Empty for the global endpoint, or eu, us, ap-southeast-1.',
      },
    ],
    docsUrl: 'https://docs.lakera.ai/docs/api/guard',
  },
  {
    id: 'bedrock_guardrails',
    name: 'Amazon Bedrock Guardrails',
    vendor: 'AWS',
    tagline: 'A guardrail configured in your AWS account: topics, content, words, personal data.',
    detects: ['Denied topics', 'Harmful content', 'Word filters', 'Personal data'],
    hosting: 'cloud',
    returns: 'verdict',
    apiKey: 'required',
    apiKeyLabel: 'Amazon Bedrock API key',
    fields: [
      { key: 'region', label: 'Region', kind: 'text', required: true, initial: 'us-east-1' },
      {
        key: 'guardrailId',
        label: 'Guardrail ID',
        kind: 'text',
        required: true,
        placeholder: 'abc123def456',
      },
      {
        key: 'guardrailVersion',
        label: 'Version',
        kind: 'text',
        required: true,
        initial: 'DRAFT',
      },
    ],
    docsUrl: 'https://docs.aws.amazon.com/bedrock/latest/userguide/guardrails.html',
  },
];

export const GUARDRAIL_PROVIDER_BY_ID: Readonly<Record<GuardrailProviderId, GuardrailProviderDef>> =
  Object.fromEntries(GUARDRAIL_PROVIDERS.map((def) => [def.id, def])) as Record<
    GuardrailProviderId,
    GuardrailProviderDef
  >;

export function isGuardrailProviderId(value: unknown): value is GuardrailProviderId {
  return (GUARDRAIL_PROVIDER_IDS as readonly unknown[]).includes(value);
}

/** A guardrail an account connected, as the API returns it. The key never leaves the server. */
export interface GuardrailConnection {
  id: string;
  provider: GuardrailProviderId;
  name: string;
  settings: Record<string, string>;
  has_api_key: boolean;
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
  result: GuardrailCheckResult | null;
  /** Why the check could not run, when `ok` is false. */
  error: string | null;
}

export const GUARDRAIL_LIMITS = {
  name: 60,
  setting: 4000,
  testText: 8000,
  perTenant: 50,
} as const;

/** The problems of a connection's settings, one message per field key. Empty when it can be saved. */
export function guardrailSettingsProblems(
  provider: GuardrailProviderId,
  settings: Record<string, string>,
): Record<string, string> {
  const problems: Record<string, string> = {};
  for (const field of GUARDRAIL_PROVIDER_BY_ID[provider].fields) {
    const value = (settings[field.key] ?? '').trim();
    if (value === '') {
      if (field.required) problems[field.key] = `${field.label} is required`;
    } else if (value.length > GUARDRAIL_LIMITS.setting) {
      problems[field.key] = `${field.label} is too long`;
    } else if (field.kind === 'url' && !/^https?:\/\/\S+$/i.test(value)) {
      problems[field.key] = `${field.label} must start with http:// or https://`;
    }
  }
  return problems;
}
