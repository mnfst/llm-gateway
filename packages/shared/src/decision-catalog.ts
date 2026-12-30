import type { GuardrailField, GuardrailProviderDef } from './guardrail-types';

/** A decision model, under the id a gateway that serves several of them gives it. */
export interface DecisionModelInfo {
  id: string;
  name: string;
  maker: string;
}

/**
 * The decision models on the market, as Vercel AI Gateway listed them on
 * 2026-12-28 (`GET /v1/models`, type `evaluation`). Used as suggestions: a
 * connection accepts any model id.
 */
export const DECISION_MODELS: readonly DecisionModelInfo[] = [
  { id: 'baseten/bison-1', name: 'Bison-1', maker: 'baseten' },
  { id: 'baseten/elephant-1', name: 'Elephant-1', maker: 'baseten' },
  { id: 'baseten/groundhog-1', name: 'Groundhog-1', maker: 'baseten' },
  { id: 'baseten/joey-1', name: 'Joey-1', maker: 'baseten' },
  { id: 'baseten/mammoth-1', name: 'Mammoth-1', maker: 'baseten' },
  { id: 'convaiinnovations/laya', name: 'Laya', maker: 'convaiinnovations' },
  { id: 'google/gemini-decision-1', name: 'Gemini Decision 1', maker: 'google' },
  { id: 'google/gemini-decision-2', name: 'Gemini Decision 2', maker: 'google' },
  { id: 'heygen/heygen-decision-1', name: 'HeyGen Decision 1', maker: 'heygen' },
  { id: 'heygen/heygen-decision-1-turbo', name: 'HeyGen Decision 1 Turbo', maker: 'heygen' },
  { id: 'langchain/raven-1', name: 'raven-1', maker: 'langchain' },
  { id: 'liquid/d1.2', name: 'Liquid d1.2', maker: 'liquid' },
  { id: 'liquid/d1.2-ultra', name: 'Liquid d1.2 Ultra', maker: 'liquid' },
  { id: 'liquid/d1.3-ultra', name: 'Liquid d1.3 Ultra', maker: 'liquid' },
  { id: 'microsoft/decision-1.1', name: 'Decision-1.1', maker: 'microsoft' },
  { id: 'microsoft/microsoft-decision-1', name: 'Decision-1', maker: 'microsoft' },
  { id: 'modaic/mo', name: 'Mo', maker: 'modaic' },
  { id: 'nace-ai/drex-max-v2', name: 'Drex Max v2', maker: 'nace-ai' },
  { id: 'nace-ai/drex-max-v2.5', name: 'Drex Max v2.5', maker: 'nace-ai' },
  { id: 'openai/gpt-6-luna-decisions', name: 'GPT-6 Luna Decisions', maker: 'openai' },
  { id: 'parallel/parallel-decisions-fast', name: 'Decisions Fast', maker: 'parallel' },
  { id: 'perplexity/pplx-decider-flash-v1.2', name: 'Decider Flash V1.2 4B', maker: 'perplexity' },
  { id: 'perplexity/pplx-decider-flash-v1.3', name: 'Decider Flash V1.3', maker: 'perplexity' },
  { id: 'perplexity/pplx-decider-v1.2', name: 'Decider V1.2 27B', maker: 'perplexity' },
  { id: 'perplexity/pplx-decider-v1.3', name: 'Decider V1.3', maker: 'perplexity' },
  { id: 'scaledown/scaledown-classify-1', name: 'Classify-1', maker: 'scaledown' },
  { id: 'subquadratic/subq-snap-1.3', name: 'SubQ Snap 1.3', maker: 'subquadratic' },
  { id: 'typesafe-ai/jev', name: 'Jev', maker: 'typesafe-ai' },
  { id: 'typesafe-ai/jev-1.13.0', name: 'Jev 1.13.0', maker: 'typesafe-ai' },
  { id: 'typesafe-ai/jev-1.14.0', name: 'Jev 1.14.0', maker: 'typesafe-ai' },
  { id: 'typesafe-ai/jev-1.16.0', name: 'Jev 1.16.0', maker: 'typesafe-ai' },
];

/**
 * What a Decision step can ask. The services also answer a score, on
 * `POST /v1/decisions` only: no step asks for one, so no card promises it.
 */
const ASKS = ['Yes or no', 'Choice'];

function modelField(
  initial: string | undefined,
  options: readonly string[],
  help?: string,
): GuardrailField {
  return { key: 'model', label: 'Model', kind: 'text', required: true, initial, options, help };
}

/** The decision model services of the catalogue. They all answer the same kinds of question. */
export const DECISION_CATALOG: readonly GuardrailProviderDef[] = [
  {
    id: 'vercel_ai_gateway',
    name: 'Vercel AI Gateway',
    vendor: 'Vercel',
    tagline: 'One key for the decision models of every lab: Jev, GPT-6 Luna, Gemini Decision…',
    detects: ASKS,
    categories: ['decision'],
    hosting: 'api',
    returns: 'decision',
    apiKey: 'required',
    apiKeyLabel: 'AI Gateway API key',
    fields: [
      modelField(
        'typesafe-ai/jev',
        DECISION_MODELS.map((model) => model.id),
        'The model a step uses unless it names another one.',
      ),
    ],
    docsUrl: 'https://vercel.com/docs/ai-gateway/sdks-and-apis/openai-decisions',
  },
  {
    id: 'openai_decisions',
    name: 'OpenAI Decisions',
    vendor: 'OpenAI',
    tagline: 'The Decisions API of OpenAI, on GPT-6 Luna.',
    detects: ASKS,
    categories: ['decision'],
    hosting: 'api',
    returns: 'decision',
    apiKey: 'required',
    apiKeyLabel: 'OpenAI API key',
    fields: [modelField('gpt-6-luna', ['gpt-6-luna'])],
    docsUrl: 'https://developers.openai.com/api/reference/resources/decisions',
  },
  {
    id: 'gemini_decisions',
    name: 'Gemini Decisions',
    vendor: 'Google',
    tagline: 'The Decisions API of Google, on Gemini Decision 2.',
    detects: ASKS,
    categories: ['decision'],
    hosting: 'api',
    returns: 'decision',
    apiKey: 'required',
    apiKeyLabel: 'Gemini API key',
    fields: [modelField('gemini-decision-2', ['gemini-decision-2', 'gemini-decision-1'])],
    docsUrl: 'https://aistudio.google.com/docs/decisions-api',
  },
  {
    id: 'typesafe_jev',
    name: 'Jev',
    vendor: 'TypeSafe AI',
    tagline: 'The decision model that started the category, from its maker.',
    detects: ASKS,
    categories: ['decision'],
    hosting: 'api',
    returns: 'decision',
    apiKey: 'required',
    apiKeyLabel: 'TypeSafe API key',
    fields: [
      modelField('jev-latest', ['jev-latest', 'jev-preview', 'jev-1.16.0', 'jev-1.14.0']),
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
  },
  {
    id: 'compatible_decisions',
    name: 'OpenAI-compatible decisions',
    vendor: 'Any endpoint',
    tagline: 'Any endpoint that speaks the OpenAI Decisions format, a self-hosted model included.',
    detects: ASKS,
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
      modelField(undefined, []),
    ],
    docsUrl: 'https://developers.openai.com/api/reference/resources/decisions',
  },
];
