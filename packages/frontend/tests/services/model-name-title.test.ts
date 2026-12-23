import { describe, it, expect } from 'vitest';
import { modelNameTitle } from '../../src/services/model-name-title';

describe('modelNameTitle', () => {
  it('returns the label alone when it already shows the id', () => {
    expect(modelNameTitle('gpt-4o', 'gpt-4o')).toBe('gpt-4o');
    expect(modelNameTitle('OpenAI / gpt-4o', 'gpt-4o')).toBe('OpenAI / gpt-4o');
  });

  it('appends the id when a display name hides it', () => {
    expect(
      modelNameTitle('Claude Sonnet 4.5', 'us.anthropic.claude-sonnet-4-5-20250929-v1:0'),
    ).toBe('Claude Sonnet 4.5 (us.anthropic.claude-sonnet-4-5-20250929-v1:0)');
  });

  it('repeats the surrounding tooltip on a second line', () => {
    expect(modelNameTitle('gpt-4o', 'gpt-4o', 'Stream unavailable')).toBe(
      'gpt-4o\nStream unavailable',
    );
    expect(modelNameTitle('gpt-4o', 'gpt-4o', null)).toBe('gpt-4o');
  });

  it('drops the internal custom-provider prefix from the id', () => {
    expect(modelNameTitle('llama-3.1-70b', 'custom:0b5c1e2a/llama-3.1-70b')).toBe('llama-3.1-70b');
    expect(modelNameTitle('Llama 3.1', 'custom:0b5c1e2a/llama-3.1-70b')).toBe(
      'Llama 3.1 (llama-3.1-70b)',
    );
  });
});
