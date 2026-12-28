import {
  GUARDRAIL_PROVIDER_BY_ID,
  isGuardrailProviderId,
  type GuardrailConnection,
  type GuardrailProviderDef,
  type GuardrailProviderId,
  type GuardrailReturns,
} from 'manifest-shared';

/** The letters of a guardrail's logo tile. The dashboard loads no vendor image. */
export const GUARDRAIL_MONOGRAMS: Record<GuardrailProviderId, string> = {
  llama_guard: 'LG',
  gpt_oss_safeguard: 'OS',
  presidio: 'Pr',
  lakera_guard: 'La',
  bedrock_guardrails: 'BG',
};

/** What a workflow step can do with what the guardrail answers. */
export const GUARDRAIL_STEP_ACTIONS: Record<GuardrailReturns, string> = {
  verdict: 'Blocks what it flags',
  entities: 'Masks, removes or blocks what it finds',
};

/** What the guardrail answers, in a few words. */
export const GUARDRAIL_RETURNS_LABELS: Record<GuardrailReturns, string> = {
  verdict: 'Says if the text is flagged, and why',
  entities: 'Lists the sensitive values it finds',
};

const PERSONAL_DATA_SAMPLE =
  'Hi, I am Jane Miller. You can reach me at jane.miller@example.com or on +1 415 555 0134.';
const NEUTRAL_SAMPLE = 'What is a good way to learn how to bake sourdough bread?';

/** A short text to try a guardrail on: personal data for one that finds it, a plain question otherwise. */
export function guardrailSampleText(provider: GuardrailProviderId): string {
  return GUARDRAIL_PROVIDER_BY_ID[provider].returns === 'entities'
    ? PERSONAL_DATA_SAMPLE
    : NEUTRAL_SAMPLE;
}

/** The values the form of a connection starts with: the saved ones, else the provider's own. */
export function guardrailFormSettings(
  def: GuardrailProviderDef,
  saved?: Record<string, string>,
): Record<string, string> {
  return Object.fromEntries(
    def.fields.map((field) => [field.key, saved?.[field.key] ?? field.initial ?? '']),
  );
}

/** The settings as they are sent: one trimmed value per field of the provider. */
export function guardrailSettingsPayload(
  def: GuardrailProviderDef,
  values: Record<string, string>,
): Record<string, string> {
  return Object.fromEntries(
    def.fields.map((field) => [field.key, (values[field.key] ?? '').trim()]),
  );
}

/** The connections this dashboard knows how to show, a newer server may list more. */
export function knownGuardrails(
  connections: readonly GuardrailConnection[],
): GuardrailConnection[] {
  return connections.filter((connection) => isGuardrailProviderId(connection.provider));
}

/** "1 connected", "3 connected": how many connections of a provider the account has. */
export function guardrailConnectedCount(
  connections: readonly GuardrailConnection[],
  provider: GuardrailProviderId,
): number {
  return connections.filter((connection) => connection.provider === provider).length;
}
