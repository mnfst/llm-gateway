import { manifestErrorDocsUrl } from '../src/manifest-error-docs';

describe('manifest error docs', () => {
  it('deep links a code to its own page', () => {
    expect(manifestErrorDocsUrl('M100')).toBe('https://manifest.build/llm-gateway/docs/errors/M100/');
  });
});
