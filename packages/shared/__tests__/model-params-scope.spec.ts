import { modelParamsScopeForRouting } from '../src/model-params-scope';

describe('modelParamsScopeForRouting', () => {
  it('prefers the header tier when present', () => {
    expect(
      modelParamsScopeForRouting({
        tier: 'standard',
        specificityCategory: 'coding',
        headerTierId: 'h1',
      }),
    ).toBe('header:h1');
  });

  it('falls back to specificity when no header tier', () => {
    expect(
      modelParamsScopeForRouting({
        tier: 'standard',
        specificityCategory: 'trading',
      }),
    ).toBe('specificity:trading');
  });

  it('falls back to the complexity tier when neither header nor specificity is set', () => {
    expect(modelParamsScopeForRouting({ tier: 'simple' })).toBe('tier:simple');
  });
});
