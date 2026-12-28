import { expandProviderNames } from '../common/utils/provider-aliases';

describe('expandProviderNames', () => {
  it('should expand zai to include z.ai', () => {
    const result = expandProviderNames(['zai']);
    expect(result.has('zai')).toBe(true);
    expect(result.has('z.ai')).toBe(true);
  });

  it('should expand z.ai to include zai', () => {
    const result = expandProviderNames(['z.ai']);
    expect(result.has('z.ai')).toBe(true);
    expect(result.has('zai')).toBe(true);
  });

  it('should handle custom: providers mixed with regular providers', () => {
    const result = expandProviderNames(['custom:cp-1', 'gemini']);
    expect(result.has('custom:cp-1')).toBe(true);
    expect(result.has('gemini')).toBe(true);
    expect(result.has('google')).toBe(true);
  });
});
