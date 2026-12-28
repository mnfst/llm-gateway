import { describe, expect, it } from 'vitest';
import {
  GUARDRAIL_PROVIDER_BY_ID,
  GUARDRAIL_PROVIDER_IDS,
  type GuardrailConnection,
} from 'manifest-shared';
import {
  GUARDRAIL_MONOGRAMS,
  guardrailConnectedCount,
  guardrailFormSettings,
  guardrailSampleText,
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
  it('has short letters for every guardrail of the catalogue', () => {
    for (const id of GUARDRAIL_PROVIDER_IDS) {
      expect(GUARDRAIL_MONOGRAMS[id]).toMatch(/^[A-Za-z]{2}$/);
    }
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
