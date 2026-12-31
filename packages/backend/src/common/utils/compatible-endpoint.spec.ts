import {
  connectionEndpoint,
  displayRegion,
  formatCompatibleEndpoint,
  parseCompatibleEndpoint,
} from './compatible-endpoint';

const STORED = 'anthropic:https://api.acme.ai/v1';
const ENDPOINT = { kind: 'anthropic' as const, baseUrl: 'https://api.acme.ai/v1' };

describe('compatible endpoint', () => {
  it('reads back what it stores', () => {
    expect(formatCompatibleEndpoint(ENDPOINT)).toBe(STORED);
    expect(parseCompatibleEndpoint(STORED)).toEqual(ENDPOINT);
  });

  it('leaves the other values of a region column alone', () => {
    for (const region of [
      null,
      undefined,
      '',
      'cn',
      'https://api.acme.ai/v1',
      'my-project/us-central1',
      'openai:http://api.acme.ai/v1',
    ]) {
      expect(parseCompatibleEndpoint(region)).toBeNull();
      expect(displayRegion(region)).toBe(region ?? null);
    }
    expect(displayRegion(STORED)).toBeNull();
  });

  it('never applies to a provider this gateway has code for', () => {
    expect(connectionEndpoint('acme', STORED)).toEqual(ENDPOINT);
    expect(connectionEndpoint('OpenAI', STORED)).toBeNull();
    expect(connectionEndpoint('google', STORED)).toBeNull();
  });
});
