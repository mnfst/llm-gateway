import { computeQualityScore, QualityScoreInput } from './quality-score.util';

function makeModel(overrides: Partial<QualityScoreInput> = {}): QualityScoreInput {
  return {
    model_name: 'test-model',
    input_price_per_token: 0.000005,
    output_price_per_token: 0.000015,
    capability_reasoning: false,
    capability_code: false,
    context_window: 128000,
    ...overrides,
  };
}

/**
 * Edge cases around negative / mixed-sign prices.
 *
 * Background (finding): the zero-price branch is gated on `totalPerM === 0`
 * (strict equality), not `<= 0`. If one of the two prices is negative and the
 * other is zero, totalPerM is negative, so the zero-price branch is bypassed
 * and the function falls through to the paid-model tree, where every
 * `>=` threshold check fails. The result is a degraded score (1 or 2),
 * NOT the zero-price scoring path. These tests pin that behavior so any
 * accidental relaxation of the gate (e.g. `<= 0`) is caught.
 */
describe('computeQualityScore — negative / mixed-sign prices', () => {
  describe('one negative + one zero (the finding scenario)', () => {
    it('does NOT promote a corrupt-priced reasoning+code model to score 3', () => {
      // If the zero-price branch were entered (e.g. via `<= 0`), this model
      // would score 3 (hasBoth && !isMini). The strict `=== 0` gate keeps
      // it on the paid branch, where -1000/M cannot satisfy any >= check,
      // and hasCode triggers `return 2`.
      const model = makeModel({
        model_name: 'corrupt-dual-cap',
        input_price_per_token: -0.001,
        output_price_per_token: 0,
        capability_reasoning: true,
        capability_code: true,
      });
      expect(computeQualityScore(model)).toBe(2);
      expect(computeQualityScore(model)).not.toBe(3);
    });

    it('does NOT promote a corrupt-priced reasoning-only model to score 3', () => {
      // Zero-price logic would return 3 for non-mini reasoning. Paid branch
      // returns 1 because hasCode is false and every >= threshold fails.
      const model = makeModel({
        model_name: 'corrupt-reasoner',
        input_price_per_token: 0,
        output_price_per_token: -0.001,
        capability_reasoning: true,
        capability_code: false,
      });
      expect(computeQualityScore(model)).toBe(1);
      expect(computeQualityScore(model)).not.toBe(3);
    });
  });
});
