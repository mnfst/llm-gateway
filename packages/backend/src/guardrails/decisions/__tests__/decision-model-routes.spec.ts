import type { DecisionProviderId } from 'manifest-shared';
import {
  directModelId,
  resolveDecisionRoute,
  vercelModelId,
  type DecisionRouteCandidate,
} from '../decision-model-routes';

interface Candidate extends DecisionRouteCandidate {
  id: string;
}

const connection = (
  id: string,
  provider: DecisionProviderId,
  settings: Record<string, string> | null = {},
): Candidate => ({ id, provider, settings });

const OPENAI = connection('openai', 'openai_decisions');
const GEMINI = connection('gemini', 'gemini_decisions');
const JEV = connection('jev', 'typesafe_jev');
const VERCEL = connection('vercel', 'vercel_ai_gateway', { model: 'typesafe-ai/jev' });
const LOCAL = connection('local', 'compatible_decisions', { model: 'my-model' });
const OTHER = connection('other', 'compatible_decisions', null);

describe('decision model routes', () => {
  it.each([
    ['openai_decisions', 'gpt-6-luna', 'gpt-6-luna'],
    ['openai_decisions', 'openai/gpt-6-luna-decisions', 'gpt-6-luna'],
    ['openai_decisions', 'openai/gpt-6-luna', null],
    ['openai_decisions', 'gpt-6-luna-mini', null],
    ['gemini_decisions', 'gemini-decision-2', 'gemini-decision-2'],
    ['gemini_decisions', 'google/gemini-decision-1', 'gemini-decision-1'],
    ['gemini_decisions', 'gemini-3-pro', null],
    ['typesafe_jev', 'jev-latest', 'jev-latest'],
    ['typesafe_jev', 'jev-1.16.0', 'jev-1.16.0'],
    ['typesafe_jev', 'typesafe-ai/jev', 'jev-latest'],
    ['typesafe_jev', 'typesafe-ai/jev-1.14.0', 'jev-1.14.0'],
    ['typesafe_jev', 'jev', null],
    ['typesafe_jev', 'gpt-6-luna', null],
    ['vercel_ai_gateway', 'gpt-6-luna', null],
    ['compatible_decisions', 'jev-latest', null],
  ] as const)("%s is sent '%s' as %p", (provider, id, sent) => {
    expect(directModelId(provider, id)).toBe(sent);
  });

  it.each([
    ['gpt-6-luna', 'openai/gpt-6-luna-decisions'],
    ['gemini-decision-2', 'google/gemini-decision-2'],
    ['jev-latest', 'typesafe-ai/jev'],
    ['jev-1.16.0', 'typesafe-ai/jev-1.16.0'],
    ['microsoft/decision-1.1', 'microsoft/decision-1.1'],
    ['typesafe-ai/jev', 'typesafe-ai/jev'],
    ['some-model', 'some-model'],
  ])("Vercel AI Gateway is sent '%s' as '%s'", (id, sent) => {
    expect(vercelModelId(id)).toBe(sent);
  });

  it("prefers the maker's own service, and sends it its bare id", () => {
    const all = [VERCEL, LOCAL, OPENAI, GEMINI, JEV];
    expect(resolveDecisionRoute('openai/gpt-6-luna-decisions', all)).toEqual({
      connection: OPENAI,
      model: 'gpt-6-luna',
    });
    expect(resolveDecisionRoute('gemini-decision-2', all)).toEqual({
      connection: GEMINI,
      model: 'gemini-decision-2',
    });
    expect(resolveDecisionRoute('typesafe-ai/jev', all)).toEqual({
      connection: JEV,
      model: 'jev-latest',
    });
  });

  it('takes the oldest of two connections to the same service', () => {
    const second = connection('jev-2', 'typesafe_jev');
    expect(resolveDecisionRoute('jev-latest', [JEV, second])?.connection).toBe(JEV);
    expect(resolveDecisionRoute('jev-latest', [second, JEV])?.connection).toBe(second);
  });

  it('then a compatible endpoint whose own model is the id', () => {
    expect(resolveDecisionRoute('my-model', [VERCEL, OTHER, LOCAL])).toEqual({
      connection: LOCAL,
      model: 'my-model',
    });
  });

  it('then Vercel AI Gateway, under the id it gives the model', () => {
    expect(resolveDecisionRoute('gpt-6-luna', [OTHER, LOCAL, VERCEL])).toEqual({
      connection: VERCEL,
      model: 'openai/gpt-6-luna-decisions',
    });
    expect(resolveDecisionRoute('microsoft/decision-1.1', [LOCAL, VERCEL])).toEqual({
      connection: VERCEL,
      model: 'microsoft/decision-1.1',
    });
  });

  it('then any compatible endpoint, the oldest first', () => {
    expect(resolveDecisionRoute('jev-latest', [OTHER, LOCAL])).toEqual({
      connection: OTHER,
      model: 'jev-latest',
    });
  });

  it('finds no route when no connection can serve the id', () => {
    expect(resolveDecisionRoute('gpt-6-luna', [GEMINI, JEV])).toBeNull();
    expect(resolveDecisionRoute('gpt-6-luna', [])).toBeNull();
  });
});
