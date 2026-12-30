import type { DecisionProviderId } from 'manifest-shared';
import type { DecisionClient } from './decision-client.types';
import { askGeminiDecisions } from './gemini-decisions.client';
import {
  askCompatibleDecisions,
  askOpenAiDecisions,
  askVercelAiGateway,
} from './openai-decisions.client';
import { askTypesafeJev } from './typesafe-jev.client';

/** The client that calls each decision model service of the catalogue. */
export const DECISION_CLIENTS: Readonly<Record<DecisionProviderId, DecisionClient>> = {
  vercel_ai_gateway: askVercelAiGateway,
  openai_decisions: askOpenAiDecisions,
  gemini_decisions: askGeminiDecisions,
  typesafe_jev: askTypesafeJev,
  compatible_decisions: askCompatibleDecisions,
};

export type { DecisionClient, DecisionClientArgs } from './decision-client.types';
