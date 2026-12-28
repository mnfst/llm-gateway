import { ACTIVATION_THRESHOLDS, KEYWORD_WEIGHTS, weightFor } from '../specificity-weights';

describe('weightFor', () => {
  describe('returns 1.0 fallback for unknown keywords', () => {
    it('returns 1 for completely unknown keyword', () => {
      expect(weightFor('unknown-keyword-xyz')).toBe(1);
    });
  });

  describe('is case-sensitive', () => {
    it('does not match "Navigate To" (titlecase)', () => {
      expect(weightFor('Navigate To')).toBe(1);
      expect(weightFor('Navigate To')).not.toBe(4);
    });
  });

  describe('does not match keywords with leading/trailing whitespace', () => {
    it('returns 1 for " navigate to" (leading space)', () => {
      expect(weightFor(' navigate to')).toBe(1);
    });
  });

  describe('map integrity', () => {
    it('all weights are positive numbers', () => {
      for (const weight of Object.values(KEYWORD_WEIGHTS)) {
        expect(typeof weight).toBe('number');
        expect(weight).toBeGreaterThan(0);
        expect(Number.isFinite(weight)).toBe(true);
      }
    });

    it('all keys are lowercased (case-sensitive lookup contract)', () => {
      for (const keyword of Object.keys(KEYWORD_WEIGHTS)) {
        expect(keyword).toBe(keyword.toLowerCase());
      }
    });
  });

  describe('spot-check anchor phrases from KEYWORD_WEIGHTS', () => {
    const anchorSamples: Array<[string, number]> = [
      ['navigate to', 4],
      ['browse to', 4],
      ['scrape', 4],
      ['crawl', 4],
      ['open url', 4],
      ['fetch url', 4],
      ['fetch the url', 4],
      ['take a screenshot', 4],
      ['web search', 4],
      ['bookmark this', 4],
      ['fill out the form', 4],
      ['browse', 3],
      ['visit', 3],
      ['navigate', 3],
      ['go to', 3],
      ['this website', 3],
      ['this webpage', 3],
      ['this site', 3],
      ['this url', 3],
      ['on this page', 3],
      ['this page', 3],
      ['this domain', 2],
      ['open the url', 2],
      ['click the', 2],
      ['click on', 2],
      ['screenshot of', 2],
      ['webpage', 2],
      ['website', 1.5],
      ['web page', 1.5],
    ];

    it.each(anchorSamples)('weightFor(%j) === %s', (keyword, expectedWeight) => {
      expect(weightFor(keyword)).toBe(expectedWeight);
    });
  });
});

describe('ACTIVATION_THRESHOLDS', () => {
  it('web_browsing threshold (3) matches the strong-anchor weight tier', () => {
    expect(ACTIVATION_THRESHOLDS.web_browsing).toBe(3);
  });

  it('all non-web_browsing categories use the 1.0 threshold', () => {
    expect(ACTIVATION_THRESHOLDS.coding).toBe(1);
    expect(ACTIVATION_THRESHOLDS.data_analysis).toBe(1);
    expect(ACTIVATION_THRESHOLDS.image_generation).toBe(1);
    expect(ACTIVATION_THRESHOLDS.video_generation).toBe(1);
    expect(ACTIVATION_THRESHOLDS.social_media).toBe(1);
    expect(ACTIVATION_THRESHOLDS.email_management).toBe(1);
    expect(ACTIVATION_THRESHOLDS.calendar_management).toBe(1);
    expect(ACTIVATION_THRESHOLDS.trading).toBe(1);
  });
});
