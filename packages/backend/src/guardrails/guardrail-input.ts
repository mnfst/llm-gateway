import { BadRequestException } from '@nestjs/common';
import {
  GUARDRAIL_LIMITS,
  GUARDRAIL_PROVIDER_BY_ID,
  guardrailSettingsProblems,
  type GuardrailProviderId,
} from 'manifest-shared';
import { isSelfHosted } from '../common/utils/detect-self-hosted';
import { validatePublicUrl } from '../common/utils/url-validation';
import { providerSettingsProblems, urlSettingKeys } from './guardrail-rules';

const API_KEY_MAX_CHARS = 4000;
/** Printable ASCII: what an Authorization header carries. */
const API_KEY_CHARS = /^[\x21-\x7e]+$/;

type Settings = Record<string, string>;
type Problems = Record<string, string>;

export function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** A 400 that names every setting in fault, so a form can show each message at its field. */
function problemsError(problems: Problems): BadRequestException {
  return new BadRequestException({
    statusCode: 400,
    error: 'Bad Request',
    message: Object.values(problems).join('. '),
    problems,
  });
}

export function parseBody(body: unknown): Record<string, unknown> {
  if (!isPlainObject(body)) throw new BadRequestException('Send a JSON object');
  return body;
}

export function parseName(value: unknown): string {
  const name = typeof value === 'string' ? value.trim() : '';
  if (name === '') throw new BadRequestException('Give the connection a name');
  if (name.length > GUARDRAIL_LIMITS.name) {
    throw new BadRequestException(`A name holds at most ${GUARDRAIL_LIMITS.name} characters`);
  }
  return name;
}

/** Keeps the settings the provider declares, trimmed; an empty one is left out. */
function declaredSettings(provider: GuardrailProviderId, value: unknown): Settings {
  if (!isPlainObject(value)) throw new BadRequestException('settings must be an object');
  const settings: Settings = {};
  for (const field of GUARDRAIL_PROVIDER_BY_ID[provider].fields) {
    const raw = value[field.key];
    if (raw === undefined || raw === null) continue;
    if (typeof raw !== 'string') throw new BadRequestException(`${field.label} must be text`);
    if (raw.trim() !== '') settings[field.key] = raw.trim();
  }
  return settings;
}

/**
 * The problems of the URLs among the settings, under the rules of custom
 * providers: a self-hosted install may reach http and private addresses,
 * Manifest Cloud may not.
 */
export async function urlSettingsProblems(
  provider: GuardrailProviderId,
  settings: Settings,
): Promise<Problems> {
  const problems: Problems = {};
  for (const key of urlSettingKeys(provider)) {
    const url = settings[key];
    if (!url) continue;
    try {
      await validatePublicUrl(url, { allowPrivate: isSelfHosted() });
    } catch (error) {
      problems[key] = (error as Error).message;
    }
  }
  return problems;
}

function originOf(url: string | undefined): string {
  try {
    return new URL(url ?? '').origin;
  } catch {
    return '';
  }
}

/**
 * Refuses new settings that send a stored key to another host than the one it
 * was entered for: whoever changes the address must know the key.
 */
export function assertKeyFollowsAddress(
  provider: GuardrailProviderId,
  stored: Settings,
  next: Settings,
): void {
  const moved = urlSettingKeys(provider).some(
    (key) => originOf(stored[key]) !== originOf(next[key]),
  );
  if (!moved) return;
  throw problemsError({ api_key: 'The address changed: enter the API key again' });
}

/** The settings to store for a provider; a 400 lists what is wrong with them. */
export async function parseSettings(
  provider: GuardrailProviderId,
  value: unknown,
): Promise<Settings> {
  const settings = declaredSettings(provider, value);
  const problems: Problems = {
    ...providerSettingsProblems(provider, settings),
    ...guardrailSettingsProblems(provider, settings),
  };
  if (Object.keys(problems).length > 0) throw problemsError(problems);
  const urlProblems = await urlSettingsProblems(provider, settings);
  if (Object.keys(urlProblems).length > 0) throw problemsError(urlProblems);
  return settings;
}

/**
 * The API key sent with a connection: `undefined` when none was sent (an
 * update keeps the stored one), `null` to store none, else the key.
 */
export function parseApiKey(
  provider: GuardrailProviderId,
  value: unknown,
): string | null | undefined {
  if (value === undefined) return undefined;
  if (GUARDRAIL_PROVIDER_BY_ID[provider].apiKey === 'none' || value === null) return null;
  if (typeof value !== 'string') throw new BadRequestException('api_key must be text');
  const key = value.trim();
  if (key === '') return null;
  if (key.length > API_KEY_MAX_CHARS || !API_KEY_CHARS.test(key)) {
    throw new BadRequestException('This does not look like an API key');
  }
  return key;
}

/** Refuses a missing key for a provider that cannot be called without one. */
export function assertApiKeyPresent(provider: GuardrailProviderId, hasKey: boolean): void {
  const def = GUARDRAIL_PROVIDER_BY_ID[provider];
  if (def.apiKey === 'required' && !hasKey) {
    throw new BadRequestException(`${def.apiKeyLabel} is required`);
  }
}

export interface GuardrailTestInput {
  text: string;
  phase: 'request' | 'response';
  /** What to ask a decision model about the text. A guardrail ignores it. */
  question?: string;
}

export function parseTestBody(body: unknown): GuardrailTestInput {
  const input = parseBody(body);
  const text = typeof input.text === 'string' ? input.text.trim() : '';
  if (text === '') throw new BadRequestException('Enter a text to test with');
  if (text.length > GUARDRAIL_LIMITS.testText) {
    throw new BadRequestException(
      `A test text holds at most ${GUARDRAIL_LIMITS.testText} characters`,
    );
  }
  const phase = input.phase ?? 'request';
  if (phase !== 'request' && phase !== 'response') {
    throw new BadRequestException('phase must be request or response');
  }
  const question = parseTestQuestion(input.question);
  return question === undefined ? { text, phase } : { text, phase, question };
}

function parseTestQuestion(value: unknown): string | undefined {
  if (value === undefined || value === null) return undefined;
  if (typeof value !== 'string') throw new BadRequestException('question must be text');
  const question = value.trim();
  if (question.length > GUARDRAIL_LIMITS.testQuestion) {
    throw new BadRequestException(
      `A test question holds at most ${GUARDRAIL_LIMITS.testQuestion} characters`,
    );
  }
  return question === '' ? undefined : question;
}
