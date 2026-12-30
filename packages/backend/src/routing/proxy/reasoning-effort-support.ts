import { Injectable } from '@nestjs/common';
import type { AuthType } from 'manifest-shared';
import { ProviderModelRegistryService } from '../../model-discovery/provider-model-registry.service';
import { ProviderParamSpecService } from '../routing-core/provider-param-spec.service';
import { resolveEndpointKey } from './provider-endpoints';

/**
 * Providers whose Chat Completions API documents `reasoning_effort`, but only
 * for some models, and with different levels per model: Groq and Mistral refuse
 * it on a model that does not reason, GLM-5.4 refuses `medium`.
 */
const EFFORT_PER_MODEL_ENDPOINTS = new Set([
  'cerebras',
  'fireworks',
  'groq',
  'meta',
  'mistral',
  'moonshot',
  'nvidia',
  'qwen',
  'zai',
]);

const NONE: readonly string[] = [];

/**
 * Tells which `reasoning_effort` levels a model takes, so the proxy forwards
 * those and keeps dropping the rest: many clients send an effort to every
 * model, and a level the model refuses would fail a request that works today.
 */
@Injectable()
export class ReasoningEffortSupport {
  constructor(
    private readonly paramSpecs: ProviderParamSpecService,
    private readonly modelRegistry: ProviderModelRegistryService,
  ) {}

  /** Empty when the model takes no effort, or when nothing says that it does. */
  async acceptedEfforts(
    provider: string,
    authType: string | undefined,
    model: string,
  ): Promise<readonly string[]> {
    // By provider: a stored region arrives as a `custom` endpoint override.
    const endpointKey = resolveEndpointKey(provider);
    if (!endpointKey || !EFFORT_PER_MODEL_ENDPOINTS.has(endpointKey)) return NONE;

    // The provider's own model list wins over the parameter catalog.
    const listed = this.modelRegistry.getModelMetadata(provider, model)?.reasoningEfforts;
    if (listed) return listed;

    const specs = await this.paramSpecs.getSpecs(provider, authType as AuthType, model);
    const values = specs.find((spec) => spec.path === 'reasoning_effort')?.values ?? NONE;
    return values.filter((value): value is string => typeof value === 'string');
  }
}
