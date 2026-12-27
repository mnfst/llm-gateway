import { computeConfidence, scoreToTier } from '../sigmoid';

const boundaries = { simpleMax: -0.1, standardMax: 0.1, complexMax: 0.35 };

describe('computeConfidence', () => {
  it('respects custom k parameter', () => {
    const lowK = computeConfidence(0.2, boundaries, 2);
    const highK = computeConfidence(0.2, boundaries, 20);
    expect(highK).toBeGreaterThan(lowK);
  });

  it('returns exactly 0.5 at the nearest boundary (zero distance)', () => {
    // Distance is Math.abs(score - boundary); at the boundary distance == 0 and sigmoid(0) == 0.5
    expect(computeConfidence(-0.1, boundaries)).toBe(0.5);
    expect(computeConfidence(0.1, boundaries)).toBe(0.5);
    expect(computeConfidence(0.35, boundaries)).toBe(0.5);
  });

  it('uses the closest boundary (not the first) to compute distance', () => {
    // score=0.34 is 0.44 from simpleMax(-0.1), 0.24 from standardMax(0.1), 0.01 from complexMax(0.35).
    // The minimum distance is 0.01, so confidence should be very close to 0.5.
    const conf = computeConfidence(0.34, boundaries);
    const expected = 1 / (1 + Math.exp(-8 * 0.01));
    expect(conf).toBeCloseTo(expected, 10);
  });

  it('produces deterministic numeric output for the default k=8 formula', () => {
    // Pin the exact computation so refactors that change the formula are caught.
    // score=0.5, nearest boundary complexMax=0.35, distance=0.15, k=8 → sigmoid(1.2).
    const conf = computeConfidence(0.5, boundaries);
    const expected = 1 / (1 + Math.exp(-8 * 0.15));
    expect(conf).toBeCloseTo(expected, 12);
  });

  it('is symmetric around each boundary (|score - b| drives the result)', () => {
    // Equal distances on either side of the same boundary yield the same confidence.
    // Distance 0.05 below simpleMax(-0.1) → score=-0.15; distance 0.05 above → score=-0.05.
    const below = computeConfidence(-0.15, boundaries);
    const above = computeConfidence(-0.05, boundaries);
    expect(below).toBeCloseTo(above, 12);
  });
});

describe('scoreToTier', () => {
  it('maps score below simpleMax to simple', () => {
    expect(scoreToTier(-0.2, boundaries)).toBe('simple');
  });

  it('maps score between simpleMax and standardMax to standard', () => {
    expect(scoreToTier(0.0, boundaries)).toBe('standard');
  });

  it('maps score between standardMax and complexMax to complex', () => {
    expect(scoreToTier(0.2, boundaries)).toBe('complex');
  });

  it('maps score above complexMax to reasoning', () => {
    expect(scoreToTier(0.5, boundaries)).toBe('reasoning');
  });

  it('maps exact boundary values correctly', () => {
    expect(scoreToTier(-0.1, boundaries)).toBe('standard');
    expect(scoreToTier(0.1, boundaries)).toBe('complex');
    expect(scoreToTier(0.35, boundaries)).toBe('reasoning');
  });
});
