import { describe, expect, it } from 'vitest';
import { failureWords } from '../../src/services/workflow-failures';

describe('failureWords', () => {
  it.each([
    ['timeout', 'no answer in time'],
    ['network', 'could not be reached'],
    ['circuit_open', 'paused after repeated failures'],
    ['too_long', 'text too long to check'],
    ['not_found', 'no longer connected'],
    ['no_guardrail', 'no guardrail chosen'],
    ['http_401', 'key refused'],
    ['http_429', 'too many calls'],
  ])('reads %s as "%s"', (reason, words) => {
    expect(failureWords(reason)).toBe(words);
  });

  it('reads the other HTTP answers by their family', () => {
    expect(failureWords('http_503')).toBe('service error');
    expect(failureWords('http_422')).toBe('refused (HTTP 422)');
  });

  it('never shows a code it does not know', () => {
    expect(failureWords('error')).toBe('failed');
    expect(failureWords('something_new')).toBe('failed');
    expect(failureWords('http_error')).toBe('failed');
  });
});
