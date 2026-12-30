import { beforeEach, describe, expect, it, vi } from 'vitest';
import { GUARDRAIL_PROVIDER_BY_ID, type GuardrailConnection } from 'manifest-shared';

const mockCreate = vi.fn();
const mockUpdate = vi.fn();
vi.mock('../../src/services/api/guardrails.js', () => ({
  createGuardrail: (...args: unknown[]) => mockCreate(...args),
  updateGuardrail: (...args: unknown[]) => mockUpdate(...args),
}));

import {
  GUARDRAIL_API_KEY_PROBLEM,
  GUARDRAIL_NAME_PROBLEM,
  guardrailFormProblems,
  guardrailKeyRequired,
  keepsStoredKey,
  sendGuardrailForm,
} from '../../src/services/guardrail-form';

const lakera = GUARDRAIL_PROVIDER_BY_ID.lakera_guard;
const llamaGuard = GUARDRAIL_PROVIDER_BY_ID.llama_guard;

const saved = (over: Partial<GuardrailConnection> = {}): GuardrailConnection => ({
  id: 'g1',
  provider: 'lakera_guard',
  name: 'Lakera',
  settings: { projectId: '', region: 'eu' },
  has_api_key: true,
  created_at: '2026-12-28T00:00:00.000Z',
  updated_at: '2026-12-28T00:00:00.000Z',
  ...over,
});

describe('guardrail form rules', () => {
  beforeEach(() => vi.clearAllMocks());

  it('requires the key of a new connection when the provider needs one', () => {
    expect(guardrailKeyRequired({ def: lakera })).toBe(true);
    expect(guardrailKeyRequired({ def: llamaGuard })).toBe(false);
  });

  it('keeps the stored key of an edited connection', () => {
    expect(keepsStoredKey({ def: lakera, connection: saved() })).toBe(true);
    expect(guardrailKeyRequired({ def: lakera, connection: saved() })).toBe(false);
    // A connection saved without its key still has to get one.
    const keyless = saved({ has_api_key: false });
    expect(keepsStoredKey({ def: lakera, connection: keyless })).toBe(false);
    expect(guardrailKeyRequired({ def: lakera, connection: keyless })).toBe(true);
  });

  it('names every field that stops the save', () => {
    const problems = guardrailFormProblems(
      { def: lakera },
      { name: '  ', settings: { projectId: '', region: '' }, apiKey: ' ' },
    );
    expect(problems).toEqual({
      [GUARDRAIL_NAME_PROBLEM]: 'Name is required',
      [GUARDRAIL_API_KEY_PROBLEM]: 'Lakera API key is required',
    });
  });

  it('adds the problems of the settings', () => {
    const problems = guardrailFormProblems(
      { def: llamaGuard },
      { name: 'Llama Guard', settings: { baseUrl: 'groq', model: '' }, apiKey: '' },
    );
    expect(problems).toEqual({
      baseUrl: 'Endpoint must start with http:// or https://',
      model: 'Model is required',
    });
  });

  it('creates a connection with trimmed values, and no key when none was typed', async () => {
    mockCreate.mockResolvedValue(saved());
    await sendGuardrailForm(
      { def: llamaGuard },
      { name: ' Safety ', settings: { baseUrl: ' https://x.test/v1 ', model: 'm' }, apiKey: ' ' },
    );
    expect(mockCreate).toHaveBeenCalledWith({
      provider: 'llama_guard',
      name: 'Safety',
      settings: { baseUrl: 'https://x.test/v1', model: 'm', ignoreCategories: '' },
    });
    expect(mockUpdate).not.toHaveBeenCalled();
  });

  it('saves an edit by id, with the new key when one was typed', async () => {
    mockUpdate.mockResolvedValue(saved());
    await sendGuardrailForm(
      { def: lakera, connection: saved() },
      { name: 'Lakera EU', settings: { projectId: '', region: 'eu' }, apiKey: ' new-key ' },
    );
    expect(mockUpdate).toHaveBeenCalledWith('g1', {
      name: 'Lakera EU',
      settings: { projectId: '', region: 'eu' },
      api_key: 'new-key',
    });
    expect(mockCreate).not.toHaveBeenCalled();
  });
});
