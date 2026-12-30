import {
  bedrockEndpoint,
  lakeraEndpoint,
  providerSettingsProblems,
  urlSettingKeys,
} from '../guardrail-rules';

describe('guardrail setting rules', () => {
  it('builds the Lakera endpoint of a region, and none for an unknown one', () => {
    expect(lakeraEndpoint({})).toBe('https://api.lakera.ai/v2/guard');
    expect(lakeraEndpoint({ region: ' us ' })).toBe('https://us.api.lakera.ai/v2/guard');
    expect(lakeraEndpoint({ region: 'ap-southeast-1' })).toBe(
      'https://ap-southeast-1.api.lakera.ai/v2/guard',
    );
    expect(lakeraEndpoint({ region: 'mars' })).toBeNull();
  });

  it('refuses a Lakera region that is not one of its own', () => {
    expect(providerSettingsProblems('lakera_guard', { region: 'eu' })).toEqual({});
    expect(providerSettingsProblems('lakera_guard', { region: 'x.evil.test/' })).toEqual({
      region: 'Region must be empty or one of eu, us, ap-southeast-1',
    });
  });

  it('refuses the Bedrock settings that cannot go into a URL', () => {
    const valid = { region: 'us-gov-west-1', guardrailId: 'Abc123', guardrailVersion: '3' };
    expect(providerSettingsProblems('bedrock_guardrails', valid)).toEqual({});
    expect(bedrockEndpoint(valid)).toBe(
      'https://bedrock-runtime.us-gov-west-1.amazonaws.com/guardrail/Abc123/version/3/apply',
    );
    const problems = providerSettingsProblems('bedrock_guardrails', {
      region: 'us-east-1.evil.test',
      guardrailId: 'a/b',
      guardrailVersion: 'latest',
    });
    expect(Object.keys(problems)).toEqual(['region', 'guardrailId', 'guardrailVersion']);
    expect(providerSettingsProblems('bedrock_guardrails', {})).toHaveProperty('guardrailId');
    expect(bedrockEndpoint({ ...valid, guardrailVersion: 'draft' })).toBeNull();
    expect(bedrockEndpoint({ ...valid, guardrailId: 'x'.repeat(65) })).toBeNull();
  });

  it('wants a Presidio confidence from 0 to 1', () => {
    expect(providerSettingsProblems('presidio', {})).toEqual({});
    expect(providerSettingsProblems('presidio', { scoreThreshold: '0.35' })).toEqual({});
    expect(providerSettingsProblems('presidio', { scoreThreshold: '1' })).toEqual({});
    for (const scoreThreshold of ['50%', '1.2', '-0.1', 'Infinity']) {
      expect(providerSettingsProblems('presidio', { scoreThreshold })).toEqual({
        scoreThreshold: 'Minimum confidence must be a number from 0 to 1',
      });
    }
  });

  it.each([
    ['azure_content_safety', 'severity', '7', '8', 'Severity must be a number from 0 to 7'],
    ['prompt_guard', 'threshold', '0.9', 'high', 'Threshold must be a number from 0 to 1'],
  ] as const)('wants a number in range for %s', (provider, key, good, bad, message) => {
    expect(providerSettingsProblems(provider, {})).toEqual({});
    expect(providerSettingsProblems(provider, { [key]: good })).toEqual({});
    expect(providerSettingsProblems(provider, { [key]: bad })).toEqual({ [key]: message });
  });

  it('wants the Jev region empty or us', () => {
    expect(providerSettingsProblems('typesafe_jev', {})).toEqual({});
    expect(providerSettingsProblems('typesafe_jev', { region: ' us ' })).toEqual({});
    expect(providerSettingsProblems('typesafe_jev', { region: 'eu.evil.test' })).toEqual({
      region: 'Region must be empty or us',
    });
  });

  it('has no rule of its own for the open models', () => {
    expect(providerSettingsProblems('llama_guard', { baseUrl: 'x' })).toEqual({});
  });

  it('lists the settings that are URLs', () => {
    expect(urlSettingKeys('llama_guard')).toEqual(['baseUrl']);
    expect(urlSettingKeys('presidio')).toEqual(['baseUrl']);
    expect(urlSettingKeys('lakera_guard')).toEqual([]);
  });
});
