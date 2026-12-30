// GENERATED FILE: do not edit by hand.
// Source: manifest-shared (GUARDRAIL_PROVIDERS + GUARDRAIL_CATEGORIES).
// Refresh with: npm run gen (runs automatically in npm run build).

/** One setting of a connection. Settings are not secret; the API key is apart. */
export interface GuardrailCatalogField {
  key: string;
  label: string;
  kind: string;
  required: boolean;
  placeholder?: string;
  help?: string;
  /** The value the dashboard form starts with. */
  initial?: string;
  /** Known values. Any other value is accepted. */
  options?: readonly string[];
}

export interface GuardrailCatalogService {
  id: string;
  name: string;
  vendor: string;
  tagline: string;
  detects: readonly string[];
  categories: readonly string[];
  hosting: string;
  returns: string;
  /** Whether the service takes an API key. */
  apiKey: 'required' | 'optional' | 'none';
  apiKeyLabel: string;
  fields: readonly GuardrailCatalogField[];
  docsUrl: string;
  kind: 'guardrail' | 'decision';
}

export interface GuardrailCatalogCategory {
  id: string;
  label: string;
  description: string;
}

export const GUARDRAIL_CATEGORY_CATALOG: readonly GuardrailCatalogCategory[] = [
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

export const GUARDRAIL_SERVICE_CATALOG: readonly GuardrailCatalogService[] = [
  {
    id: 'llama_guard',
    name: 'Llama Guard',
    vendor: 'Meta',
    tagline: 'Open safety model: flags harmful requests and answers in 14 hazard categories.',
    detects: ['Violence', 'Hate', 'Self-harm', 'Sexual content', 'Criminal advice'],
    categories: ['content_policy'],
    hosting: 'open_model',
    returns: 'verdict',
    apiKey: 'optional',
    apiKeyLabel: 'API key of the endpoint',
    fields: [
      {
        key: 'baseUrl',
        label: 'Endpoint',
        kind: 'url',
        required: true,
        placeholder: 'https://api.groq.com/openai/v1',
        help: 'Any OpenAI-compatible endpoint that serves the model: Groq, OpenRouter, Together, Ollama (http://localhost:11434/v1)…',
        initial: 'https://api.groq.com/openai/v1',
      },
      {
        key: 'model',
        label: 'Model',
        kind: 'text',
        required: true,
        initial: 'meta-llama/llama-guard-4-12b',
        help: 'The id the endpoint gives the model, for example llama-guard3 on Ollama.',
      },
      {
        key: 'ignoreCategories',
        label: 'Categories to ignore',
        kind: 'text',
        required: false,
        placeholder: 'Privacy, Specialized Advice',
        help: 'Comma-separated. A text flagged only for these goes through. Empty: every category blocks.',
      },
    ],
    docsUrl: 'https://www.llama.com/docs/model-cards-and-prompt-formats/llama-guard-4/',
    kind: 'guardrail',
  },
  {
    id: 'gpt_oss_safeguard',
    name: 'gpt-oss-safeguard',
    vendor: 'OpenAI',
    tagline: 'Open reasoning model that applies a policy you write: denied topics, house rules.',
    detects: ['Your own policy', 'Denied topics'],
    categories: ['content_policy', 'prompt_injection'],
    hosting: 'open_model',
    returns: 'verdict',
    apiKey: 'optional',
    apiKeyLabel: 'API key of the endpoint',
    fields: [
      {
        key: 'baseUrl',
        label: 'Endpoint',
        kind: 'url',
        required: true,
        placeholder: 'https://api.groq.com/openai/v1',
        help: 'Any OpenAI-compatible endpoint that serves the model: Groq, OpenRouter, Together, Ollama (http://localhost:11434/v1)…',
        initial: 'https://api.groq.com/openai/v1',
      },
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
    kind: 'guardrail',
  },
  {
    id: 'presidio',
    name: 'Presidio',
    vendor: 'Microsoft',
    tagline: 'Open-source detection of personal data, run on your own servers.',
    detects: ['Names', 'Emails', 'Phones', 'Cards', 'Bank accounts', 'Locations'],
    categories: ['data_protection'],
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
      {
        key: 'language',
        label: 'Language',
        kind: 'text',
        required: false,
        initial: 'en',
      },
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
    kind: 'guardrail',
  },
  {
    id: 'lakera_guard',
    name: 'Lakera Guard',
    vendor: 'Lakera',
    tagline: 'Hosted API that catches prompt injections and jailbreak attempts.',
    detects: ['Prompt injection', 'Jailbreaks', 'Data leakage'],
    categories: ['prompt_injection', 'content_policy'],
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
    kind: 'guardrail',
  },
  {
    id: 'bedrock_guardrails',
    name: 'Amazon Bedrock Guardrails',
    vendor: 'AWS',
    tagline: 'A guardrail configured in your AWS account: topics, content, words, personal data.',
    detects: ['Denied topics', 'Harmful content', 'Word filters', 'Personal data'],
    categories: ['content_policy', 'prompt_injection', 'data_protection'],
    hosting: 'cloud',
    returns: 'verdict',
    apiKey: 'required',
    apiKeyLabel: 'Amazon Bedrock API key',
    fields: [
      {
        key: 'region',
        label: 'Region',
        kind: 'text',
        required: true,
        initial: 'us-east-1',
      },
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
    kind: 'guardrail',
  },
  {
    id: 'openai_moderation',
    name: 'OpenAI Moderation',
    vendor: 'OpenAI',
    tagline: 'Free moderation endpoint: flags harmful text in 13 categories.',
    detects: ['Harassment', 'Hate', 'Self-harm', 'Sexual content', 'Violence', 'Illicit'],
    categories: ['content_policy'],
    hosting: 'api',
    returns: 'verdict',
    apiKey: 'required',
    apiKeyLabel: 'OpenAI API key',
    fields: [
      {
        key: 'model',
        label: 'Model',
        kind: 'text',
        required: true,
        initial: 'omni-moderation-latest',
      },
      {
        key: 'ignoreCategories',
        label: 'Categories to ignore',
        kind: 'text',
        required: false,
        placeholder: 'harassment, violence',
        help: 'Comma-separated. A text flagged only for these goes through. Empty: every category blocks.',
      },
    ],
    docsUrl: 'https://platform.openai.com/docs/guides/moderation',
    kind: 'guardrail',
  },
  {
    id: 'azure_content_safety',
    name: 'Azure AI Content Safety',
    vendor: 'Microsoft',
    tagline: 'Flags hate, sexual, self-harm and violent content from the severity you choose.',
    detects: ['Hate', 'Sexual content', 'Self-harm', 'Violence'],
    categories: ['content_policy'],
    hosting: 'cloud',
    returns: 'verdict',
    apiKey: 'required',
    apiKeyLabel: 'Content Safety key',
    fields: [
      {
        key: 'endpoint',
        label: 'Endpoint',
        kind: 'url',
        required: true,
        placeholder: 'https://my-resource.cognitiveservices.azure.com',
      },
      {
        key: 'severity',
        label: 'Blocks from severity',
        kind: 'text',
        required: false,
        initial: '2',
        help: 'From 0 to 7. A category rated at this severity or above is flagged.',
      },
      {
        key: 'ignoreCategories',
        label: 'Categories to ignore',
        kind: 'text',
        required: false,
        placeholder: 'Violence',
        help: 'Comma-separated. A text flagged only for these goes through. Empty: every category blocks.',
      },
    ],
    docsUrl: 'https://learn.microsoft.com/azure/ai-services/content-safety/',
    kind: 'guardrail',
  },
  {
    id: 'prompt_guard',
    name: 'Llama Prompt Guard',
    vendor: 'Meta',
    tagline: 'Small open model that spots prompt injections and jailbreaks.',
    detects: ['Prompt injection', 'Jailbreaks'],
    categories: ['prompt_injection'],
    hosting: 'open_model',
    returns: 'verdict',
    apiKey: 'optional',
    apiKeyLabel: 'API key of the endpoint',
    fields: [
      {
        key: 'baseUrl',
        label: 'Endpoint',
        kind: 'url',
        required: true,
        placeholder: 'https://api.groq.com/openai/v1',
        help: 'Any OpenAI-compatible endpoint that serves the model: Groq, OpenRouter, Together, Ollama (http://localhost:11434/v1)…',
        initial: 'https://api.groq.com/openai/v1',
      },
      {
        key: 'model',
        label: 'Model',
        kind: 'text',
        required: true,
        initial: 'meta-llama/llama-prompt-guard-2-86m',
      },
      {
        key: 'threshold',
        label: 'Flags from score',
        kind: 'text',
        required: false,
        initial: '0.5',
        help: 'From 0 to 1. The model reads 512 tokens at a time: a long text is checked in parts.',
      },
    ],
    docsUrl: 'https://www.llama.com/docs/model-cards-and-prompt-formats/prompt-guard/',
    kind: 'guardrail',
  },
  {
    id: 'azure_prompt_shields',
    name: 'Azure Prompt Shields',
    vendor: 'Microsoft',
    tagline:
      'Detects attacks in the user message and in the text sent with it, such as tool results.',
    detects: ['Prompt injection', 'Jailbreaks', 'Attacks hidden in tool results'],
    categories: ['prompt_injection'],
    hosting: 'cloud',
    returns: 'verdict',
    apiKey: 'required',
    apiKeyLabel: 'Content Safety key',
    fields: [
      {
        key: 'endpoint',
        label: 'Endpoint',
        kind: 'url',
        required: true,
        placeholder: 'https://my-resource.cognitiveservices.azure.com',
      },
    ],
    docsUrl:
      'https://learn.microsoft.com/azure/ai-services/content-safety/concepts/jailbreak-detection',
    kind: 'guardrail',
  },
  {
    id: 'vercel_ai_gateway',
    name: 'Vercel AI Gateway',
    vendor: 'Vercel',
    tagline: 'One key for the decision models of every lab: Jev, GPT-6 Luna, Gemini Decision…',
    detects: ['Yes or no', 'Choice'],
    categories: ['decision'],
    hosting: 'api',
    returns: 'decision',
    apiKey: 'required',
    apiKeyLabel: 'AI Gateway API key',
    fields: [
      {
        key: 'model',
        label: 'Model',
        kind: 'text',
        required: true,
        initial: 'typesafe-ai/jev',
        options: [
          'baseten/bison-1',
          'baseten/elephant-1',
          'baseten/groundhog-1',
          'baseten/joey-1',
          'baseten/mammoth-1',
          'convaiinnovations/laya',
          'google/gemini-decision-1',
          'google/gemini-decision-2',
          'heygen/heygen-decision-1',
          'heygen/heygen-decision-1-turbo',
          'langchain/raven-1',
          'liquid/d1.2',
          'liquid/d1.2-ultra',
          'liquid/d1.3-ultra',
          'microsoft/decision-1.1',
          'microsoft/microsoft-decision-1',
          'modaic/mo',
          'nace-ai/drex-max-v2',
          'nace-ai/drex-max-v2.5',
          'openai/gpt-6-luna-decisions',
          'parallel/parallel-decisions-fast',
          'perplexity/pplx-decider-flash-v1.2',
          'perplexity/pplx-decider-flash-v1.3',
          'perplexity/pplx-decider-v1.2',
          'perplexity/pplx-decider-v1.3',
          'scaledown/scaledown-classify-1',
          'subquadratic/subq-snap-1.3',
          'typesafe-ai/jev',
          'typesafe-ai/jev-1.13.0',
          'typesafe-ai/jev-1.14.0',
          'typesafe-ai/jev-1.16.0',
        ],
        help: 'The model a step uses unless it names another one.',
      },
    ],
    docsUrl: 'https://vercel.com/docs/ai-gateway/sdks-and-apis/openai-decisions',
    kind: 'decision',
  },
  {
    id: 'openai_decisions',
    name: 'OpenAI Decisions',
    vendor: 'OpenAI',
    tagline: 'The Decisions API of OpenAI, on GPT-6 Luna.',
    detects: ['Yes or no', 'Choice'],
    categories: ['decision'],
    hosting: 'api',
    returns: 'decision',
    apiKey: 'required',
    apiKeyLabel: 'OpenAI API key',
    fields: [
      {
        key: 'model',
        label: 'Model',
        kind: 'text',
        required: true,
        initial: 'gpt-6-luna',
        options: ['gpt-6-luna'],
      },
    ],
    docsUrl: 'https://developers.openai.com/api/reference/resources/decisions',
    kind: 'decision',
  },
  {
    id: 'gemini_decisions',
    name: 'Gemini Decisions',
    vendor: 'Google',
    tagline: 'The Decisions API of Google, on Gemini Decision 2.',
    detects: ['Yes or no', 'Choice'],
    categories: ['decision'],
    hosting: 'api',
    returns: 'decision',
    apiKey: 'required',
    apiKeyLabel: 'Gemini API key',
    fields: [
      {
        key: 'model',
        label: 'Model',
        kind: 'text',
        required: true,
        initial: 'gemini-decision-2',
        options: ['gemini-decision-2', 'gemini-decision-1'],
      },
    ],
    docsUrl: 'https://aistudio.google.com/docs/decisions-api',
    kind: 'decision',
  },
  {
    id: 'typesafe_jev',
    name: 'Jev',
    vendor: 'TypeSafe AI',
    tagline: 'The decision model that started the category, from its maker.',
    detects: ['Yes or no', 'Choice'],
    categories: ['decision'],
    hosting: 'api',
    returns: 'decision',
    apiKey: 'required',
    apiKeyLabel: 'TypeSafe API key',
    fields: [
      {
        key: 'model',
        label: 'Model',
        kind: 'text',
        required: true,
        initial: 'jev-latest',
        options: ['jev-latest', 'jev-preview', 'jev-1.16.0', 'jev-1.14.0'],
      },
      {
        key: 'region',
        label: 'Region',
        kind: 'text',
        required: false,
        placeholder: 'us',
        help: 'Empty for the global endpoint, or us to keep processing in the United States.',
      },
    ],
    docsUrl: 'https://docs.typesafe.ai/api-reference',
    kind: 'decision',
  },
  {
    id: 'compatible_decisions',
    name: 'OpenAI-compatible decisions',
    vendor: 'Any endpoint',
    tagline: 'Any endpoint that speaks the OpenAI Decisions format, a self-hosted model included.',
    detects: ['Yes or no', 'Choice'],
    categories: ['decision'],
    hosting: 'self_hosted',
    returns: 'decision',
    apiKey: 'optional',
    apiKeyLabel: 'API key of the endpoint',
    fields: [
      {
        key: 'baseUrl',
        label: 'Endpoint',
        kind: 'url',
        required: true,
        placeholder: 'https://ai-gateway.vercel.sh/v1',
        help: 'The base URL: the gateway adds /decisions.',
      },
      {
        key: 'model',
        label: 'Model',
        kind: 'text',
        required: true,
        options: [],
      },
    ],
    docsUrl: 'https://developers.openai.com/api/reference/resources/decisions',
    kind: 'decision',
  },
];
