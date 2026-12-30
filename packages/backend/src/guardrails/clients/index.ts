import type { GuardrailCheckProviderId } from 'manifest-shared';
import type { GuardrailClient } from '../guardrail-check.types';
import { checkWithAzureContentSafety } from './azure-content-safety.client';
import { checkWithAzurePromptShields } from './azure-prompt-shields.client';
import { checkWithBedrockGuardrails } from './bedrock-guardrails.client';
import { checkWithGptOssSafeguard } from './gpt-oss-safeguard.client';
import { checkWithLakeraGuard } from './lakera-guard.client';
import { checkWithLlamaGuard } from './llama-guard.client';
import { checkWithOpenAiModeration } from './openai-moderation.client';
import { checkWithPresidio } from './presidio.client';
import { checkWithPromptGuard } from './prompt-guard.client';

/** The client that calls each guardrail of the catalogue. */
export const GUARDRAIL_CLIENTS: Readonly<Record<GuardrailCheckProviderId, GuardrailClient>> = {
  llama_guard: checkWithLlamaGuard,
  gpt_oss_safeguard: checkWithGptOssSafeguard,
  presidio: checkWithPresidio,
  lakera_guard: checkWithLakeraGuard,
  bedrock_guardrails: checkWithBedrockGuardrails,
  openai_moderation: checkWithOpenAiModeration,
  azure_content_safety: checkWithAzureContentSafety,
  prompt_guard: checkWithPromptGuard,
  azure_prompt_shields: checkWithAzurePromptShields,
};
