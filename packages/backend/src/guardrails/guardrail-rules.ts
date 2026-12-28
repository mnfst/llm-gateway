import { GUARDRAIL_PROVIDER_BY_ID, type GuardrailProviderId } from 'manifest-shared';

/**
 * Rules of the settings that end up in a URL. They are checked when a
 * connection is saved and again when its URL is built, so a stored value can
 * never point a check at another host or path.
 */

export const LAKERA_REGIONS: readonly string[] = ['eu', 'us', 'ap-southeast-1'];

const BEDROCK_REGION = /^[a-z]{2}(-[a-z]+)+-\d$/;
const BEDROCK_GUARDRAIL_ID = /^[a-z0-9]{1,64}$/i;
const BEDROCK_VERSION = /^(DRAFT|\d{1,8})$/;

type Settings = Record<string, string>;
type Problems = Record<string, string>;

const value = (settings: Settings, key: string): string => (settings[key] ?? '').trim();

/** The Lakera Guard endpoint of a connection; null when its region is not one Lakera has. */
export function lakeraEndpoint(settings: Settings): string | null {
  const region = value(settings, 'region');
  if (region === '') return 'https://api.lakera.ai/v2/guard';
  if (!LAKERA_REGIONS.includes(region)) return null;
  return `https://${region}.api.lakera.ai/v2/guard`;
}

function bedrockProblems(settings: Settings): Problems {
  const problems: Problems = {};
  if (!BEDROCK_REGION.test(value(settings, 'region'))) {
    problems.region = 'Region must be an AWS region, for example us-east-1';
  }
  if (!BEDROCK_GUARDRAIL_ID.test(value(settings, 'guardrailId'))) {
    problems.guardrailId = 'Guardrail ID holds letters and digits only';
  }
  if (!BEDROCK_VERSION.test(value(settings, 'guardrailVersion'))) {
    problems.guardrailVersion = 'Version must be DRAFT or a number';
  }
  return problems;
}

/** The ApplyGuardrail endpoint of a connection; null when a setting cannot go into a URL. */
export function bedrockEndpoint(settings: Settings): string | null {
  if (Object.keys(bedrockProblems(settings)).length > 0) return null;
  const host = `bedrock-runtime.${value(settings, 'region')}.amazonaws.com`;
  const id = value(settings, 'guardrailId');
  return `https://${host}/guardrail/${id}/version/${value(settings, 'guardrailVersion')}/apply`;
}

function presidioProblems(settings: Settings): Problems {
  const raw = value(settings, 'scoreThreshold');
  if (raw === '') return {};
  const threshold = Number(raw);
  if (Number.isFinite(threshold) && threshold >= 0 && threshold <= 1) return {};
  return { scoreThreshold: 'Minimum confidence must be a number from 0 to 1' };
}

function lakeraProblems(settings: Settings): Problems {
  if (lakeraEndpoint(settings) !== null) return {};
  return { region: `Region must be empty or one of ${LAKERA_REGIONS.join(', ')}` };
}

const PROVIDER_RULES: Partial<Record<GuardrailProviderId, (settings: Settings) => Problems>> = {
  presidio: presidioProblems,
  lakera_guard: lakeraProblems,
  bedrock_guardrails: bedrockProblems,
};

/** What a provider refuses beyond the generic rules, one message per setting key. */
export function providerSettingsProblems(
  provider: GuardrailProviderId,
  settings: Settings,
): Problems {
  return PROVIDER_RULES[provider]?.(settings) ?? {};
}

/** The keys of the settings a provider reads as URLs. */
export function urlSettingKeys(provider: GuardrailProviderId): string[] {
  return GUARDRAIL_PROVIDER_BY_ID[provider].fields
    .filter((field) => field.kind === 'url')
    .map((field) => field.key);
}
