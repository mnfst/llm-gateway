import { DECISION_CATALOG } from './decision-catalog';
import { GUARDRAIL_CATALOG } from './guardrail-catalog';
import {
  DECISION_PROVIDER_IDS,
  GUARDRAIL_LIMITS,
  GUARDRAIL_PROVIDER_IDS,
  type DecisionProviderId,
  type GuardrailCategory,
  type GuardrailProviderDef,
  type GuardrailProviderId,
} from './guardrail-types';

export * from './guardrail-types';
export { DECISION_MODELS, type DecisionModelInfo } from './decision-catalog';

/** Every service an account can connect, in catalogue order: guardrails, then decision models. */
export const GUARDRAIL_PROVIDERS: readonly GuardrailProviderDef[] = [
  ...GUARDRAIL_CATALOG,
  ...DECISION_CATALOG,
];

export const GUARDRAIL_PROVIDER_BY_ID: Readonly<Record<GuardrailProviderId, GuardrailProviderDef>> =
  Object.fromEntries(GUARDRAIL_PROVIDERS.map((def) => [def.id, def])) as Record<
    GuardrailProviderId,
    GuardrailProviderDef
  >;

export function isGuardrailProviderId(value: unknown): value is GuardrailProviderId {
  return (GUARDRAIL_PROVIDER_IDS as readonly unknown[]).includes(value);
}

/** The services listed under a category: the ones it is the first category of. */
export function guardrailProvidersIn(category: GuardrailCategory): GuardrailProviderDef[] {
  return GUARDRAIL_PROVIDERS.filter((def) => def.categories[0] === category);
}

/** True for a decision model, which answers a step's question instead of checking a text. */
export function isDecisionProvider(provider: GuardrailProviderId): provider is DecisionProviderId {
  return (DECISION_PROVIDER_IDS as readonly string[]).includes(provider);
}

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
