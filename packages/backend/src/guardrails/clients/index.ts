import type { GuardrailProviderId } from 'manifest-shared';
import type { GuardrailClient } from '../guardrail-check.types';
import { checkWithBedrockGuardrails } from './bedrock-guardrails.client';
import { checkWithGptOssSafeguard } from './gpt-oss-safeguard.client';
import { checkWithLakeraGuard } from './lakera-guard.client';
import { checkWithLlamaGuard } from './llama-guard.client';
import { checkWithPresidio } from './presidio.client';

/** The client that calls each guardrail of the catalogue. */
export const GUARDRAIL_CLIENTS: Readonly<Record<GuardrailProviderId, GuardrailClient>> = {
  llama_guard: checkWithLlamaGuard,
  gpt_oss_safeguard: checkWithGptOssSafeguard,
  presidio: checkWithPresidio,
  lakera_guard: checkWithLakeraGuard,
  bedrock_guardrails: checkWithBedrockGuardrails,
};
