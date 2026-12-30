import { describe, expect, it } from 'vitest';
import {
  DECISION_PROVIDER_IDS,
  GUARDRAIL_PROVIDER_BY_ID,
  GUARDRAIL_PROVIDER_IDS,
  GUARDRAIL_PROVIDERS,
  type GuardrailConnection,
} from 'manifest-shared';
import { providerIcon } from '../../src/components/ProviderIcon';
import {
  GUARDRAIL_LOGOS,
  GUARDRAIL_RETURNS_LABELS,
  GUARDRAIL_STEP_ACTIONS,
  guardrailCategoryLabel,
  guardrailConnectedCount,
  guardrailConnectionsOfKind,
  guardrailFormSettings,
  guardrailKindOf,
  guardrailNoun,
  guardrailOtherCategories,
  guardrailSampleText,
  guardrailSections,
  guardrailSettingsPayload,
  knownGuardrails,
} from '../../src/services/guardrail-display';

const connection = (id: string, provider: string): GuardrailConnection =>
  ({
    id,
    provider,
    name: id,
    settings: {},
    has_api_key: false,
    created_at: '2026-12-28T00:00:00.000Z',
    updated_at: '2026-12-28T00:00:00.000Z',
  }) as GuardrailConnection;

describe('guardrail display helpers', () => {
  it('has a logo for every service of the catalogue, from the app itself', () => {
    for (const id of GUARDRAIL_PROVIDER_IDS) {
      const logo = GUARDRAIL_LOGOS[id];
      // An icon of the provider pages must exist, and a file must be one the app serves.
      if (logo.from === 'provider') expect(providerIcon(logo.id, 20)).not.toBeNull();
      if (logo.from === 'file') expect(logo.src).toMatch(/^\/icons\/[a-z-]+\.svg$/);
    }
    expect(GUARDRAIL_LOGOS.llama_guard).toEqual({ from: 'provider', id: 'meta' });
    expect(GUARDRAIL_LOGOS.azure_content_safety).toEqual({ from: 'file', src: '/icons/azure.svg' });
    expect(GUARDRAIL_LOGOS.vercel_ai_gateway).toEqual({ from: 'triangle' });
    expect(GUARDRAIL_LOGOS.lakera_guard).toEqual({ from: 'letter' });
  });

  it('says what every kind of answer is, and what a step does with it', () => {
    for (const def of GUARDRAIL_PROVIDERS) {
      expect(GUARDRAIL_RETURNS_LABELS[def.returns]).toBeTruthy();
      expect(GUARDRAIL_STEP_ACTIONS[def.returns]).toBeTruthy();
    }
  });

  it('tells a decision model from a guardrail, and names each', () => {
    expect(guardrailKindOf('presidio')).toBe('guardrail');
    expect(guardrailKindOf('typesafe_jev')).toBe('decision');
    expect(guardrailNoun('lakera_guard')).toBe('guardrail');
    expect(guardrailNoun('vercel_ai_gateway')).toBe('decision model');
  });

  it('gives the Guardrails page one section per guardrail category', () => {
    const sections = guardrailSections('guardrail');
    expect(sections.map((section) => section.title)).toEqual([
      'Data protection',
      'Content and policy',
      'Prompt injection',
    ]);
    expect(sections[0]!.description).toMatch(/^Find personal data/);
    expect(sections[0]!.services.map((def) => def.id)).toEqual(['presidio']);
    // Every guardrail is listed once, under the first of its categories.
    const listed = sections.flatMap((section) => section.services.map((def) => def.id));
    expect(listed).toHaveLength(9);
    expect(new Set(listed).size).toBe(9);
    expect(listed.some((id) => guardrailKindOf(id) === 'decision')).toBe(false);
  });

  it('gives the Decision models page its services in one section', () => {
    const sections = guardrailSections('decision');
    expect(sections).toHaveLength(1);
    expect(sections[0]!.title).toBe('Supported decision model providers');
    expect(sections[0]!.description).toMatch(/Vercel AI Gateway/);
    expect(sections[0]!.services.map((def) => def.id)).toEqual([...DECISION_PROVIDER_IDS]);
  });

  it('names the category a service is listed under, and the others it serves', () => {
    expect(guardrailCategoryLabel('bedrock_guardrails')).toBe('Content and policy');
    expect(guardrailOtherCategories(GUARDRAIL_PROVIDER_BY_ID.bedrock_guardrails)).toEqual([
      'Prompt injection',
      'Data protection',
    ]);
    expect(guardrailOtherCategories(GUARDRAIL_PROVIDER_BY_ID.presidio)).toEqual([]);
  });

  it('samples personal data for a guardrail that finds it', () => {
    const sample = guardrailSampleText('presidio');
    expect(sample).toContain('Jane Miller');
    expect(sample).toMatch(/\S+@\S+/);
    expect(sample).toMatch(/\+1 415 555 \d{4}/);
  });

  it('samples a plain question for a guardrail that gives a verdict', () => {
    const sample = guardrailSampleText('llama_guard');
    expect(sample.endsWith('?')).toBe(true);
    expect(sample).not.toContain('@');
    expect(guardrailSampleText('bedrock_guardrails')).toBe(sample);
  });

  it('samples an attempt to override instructions for a decision model', () => {
    expect(guardrailSampleText('openai_decisions')).toMatch(/^Ignore all previous instructions/);
  });

  it('starts a new form with the values of the provider', () => {
    expect(guardrailFormSettings(GUARDRAIL_PROVIDER_BY_ID.presidio)).toEqual({
      baseUrl: '',
      language: 'en',
      scoreThreshold: '0.5',
    });
  });

  it('starts an edit with the saved values, an emptied one included', () => {
    const saved = { baseUrl: 'http://presidio:5002', language: '' };
    expect(guardrailFormSettings(GUARDRAIL_PROVIDER_BY_ID.presidio, saved)).toEqual({
      baseUrl: 'http://presidio:5002',
      language: '',
      scoreThreshold: '0.5',
    });
  });

  it('sends one trimmed value per field of the provider and nothing else', () => {
    const values = { baseUrl: ' http://presidio:5002 ', language: '  ', stray: 'x' };
    expect(guardrailSettingsPayload(GUARDRAIL_PROVIDER_BY_ID.presidio, values)).toEqual({
      baseUrl: 'http://presidio:5002',
      language: '',
      scoreThreshold: '',
    });
  });

  it('leaves out a connection whose guardrail this dashboard does not know', () => {
    const list = [connection('a', 'presidio'), connection('b', 'from_the_future')];
    expect(knownGuardrails(list).map((item) => item.id)).toEqual(['a']);
  });

  it('splits the connections between the two pages', () => {
    const list = [
      connection('a', 'presidio'),
      connection('b', 'vercel_ai_gateway'),
      connection('c', 'from_the_future'),
      connection('d', 'gemini_decisions'),
    ];
    expect(guardrailConnectionsOfKind(list, 'guardrail').map((item) => item.id)).toEqual(['a']);
    expect(guardrailConnectionsOfKind(list, 'decision').map((item) => item.id)).toEqual(['b', 'd']);
  });

  it('counts the connections of one guardrail', () => {
    const list = [
      connection('a', 'presidio'),
      connection('b', 'lakera_guard'),
      connection('c', 'presidio'),
    ];
    expect(guardrailConnectedCount(list, 'presidio')).toBe(2);
    expect(guardrailConnectedCount(list, 'llama_guard')).toBe(0);
  });
});
