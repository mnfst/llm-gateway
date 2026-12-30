import { readModel, readNumber, readUsage } from '../clients/decision-read';

describe('decision answer readers', () => {
  it('reads a finite number only', () => {
    expect(readNumber(0.5)).toBe(0.5);
    expect(readNumber(0)).toBe(0);
    expect(readNumber('0.5')).toBeNull();
    expect(readNumber(Number.NaN)).toBeNull();
    expect(readNumber(Number.POSITIVE_INFINITY)).toBeNull();
    expect(readNumber(undefined)).toBeNull();
  });

  it('reads token counts, and sums them when there is no total', () => {
    expect(readUsage(10, 2, 15)).toEqual({ input_tokens: 10, output_tokens: 2, total_tokens: 15 });
    expect(readUsage(10, 2)).toEqual({ input_tokens: 10, output_tokens: 2, total_tokens: 12 });
    expect(readUsage(10, 2, 'many').total_tokens).toBe(12);
  });

  it('counts 0 for a missing or impossible count', () => {
    expect(readUsage(undefined, -3, -1)).toEqual({
      input_tokens: 0,
      output_tokens: 0,
      total_tokens: 0,
    });
  });

  it('keeps the model the service names, else the requested one', () => {
    expect(readModel('served', 'asked')).toBe('served');
    expect(readModel(' ', 'asked')).toBe('asked');
    expect(readModel(undefined, 'asked')).toBe('asked');
  });
});
