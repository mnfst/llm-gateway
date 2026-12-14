import { describe, expect, it } from 'vitest';
import {
  daysPhrase,
  deprecationSentence,
  deprecationTagLabel,
  deprecationTone,
  formatLongDay,
  formatShortDay,
} from '../../src/services/model-deprecation-copy.js';
import { deprecation } from './model-deprecation-fixtures.js';

describe('date formatting', () => {
  it('prints a catalogue day without shifting it by the local time zone', () => {
    expect(formatShortDay('2027-01-06')).toBe('Jan 6, 2027');
    expect(formatLongDay('2027-01-06')).toBe('January 6, 2027');
    expect(formatShortDay('2026-12-31')).toBe('Dec 31, 2026');
  });
});

describe('daysPhrase', () => {
  it('names today and tomorrow, and counts the rest', () => {
    expect(daysPhrase(0)).toBe('today');
    expect(daysPhrase(-2)).toBe('today');
    expect(daysPhrase(1)).toBe('tomorrow');
    expect(daysPhrase(12)).toBe('in 12 days');
  });
});

describe('deprecationTone', () => {
  it('is danger once retired, warning when imminent, neutral otherwise', () => {
    expect(deprecationTone({ level: 'retired' })).toBe('danger');
    expect(deprecationTone({ level: 'imminent' })).toBe('warning');
    expect(deprecationTone({ level: 'scheduled' })).toBe('neutral');
    expect(deprecationTone({ level: 'deprecated' })).toBe('neutral');
    expect(deprecationTone({ level: 'redirected' })).toBe('neutral');
  });
});

describe('deprecationTagLabel', () => {
  const label = (level: string, shutdown_on: string | null, days: number | null) =>
    deprecationTagLabel({ level, shutdown_on, days_until_shutdown: days } as never);

  it('labels each level', () => {
    expect(label('retired', '2026-10-01', -57)).toBe('Retired');
    expect(label('redirected', null, null)).toBe('Redirected');
    expect(label('deprecated', null, null)).toBe('Deprecated');
    expect(label('scheduled', '2027-01-06', 40)).toBe('Retires Jan 6, 2027');
  });

  it('counts the days of an imminent shutdown', () => {
    expect(label('imminent', '2026-12-09', 12)).toBe('Retires in 12 days');
    expect(label('imminent', '2026-11-28', 1)).toBe('Retires tomorrow');
    expect(label('imminent', '2026-11-27', 0)).toBe('Retires today');
  });

  it('stays sensible when a date is missing', () => {
    expect(label('imminent', null, null)).toBe('Retires soon');
    expect(label('scheduled', null, null)).toBe('Deprecated');
  });
});

describe('deprecationSentence', () => {
  it('announces a coming shutdown, with the replacement', () => {
    expect(deprecationSentence(deprecation())).toBe(
      'OpenAI shuts down gpt-4o-mini-tts on January 6, 2027. Move to gpt-realtime-2.1-mini, recommended by OpenAI.',
    );
  });

  it('says calls fail once the model is retired', () => {
    expect(
      deprecationSentence(
        deprecation({ level: 'retired', shutdown_on: '2026-10-01', replacement: null }),
      ),
    ).toBe('OpenAI shut down gpt-4o-mini-tts on October 1, 2026. Calls to it fail.');
  });

  it('says no date is known for a plain deprecation', () => {
    expect(
      deprecationSentence(
        deprecation({ level: 'deprecated', shutdown_on: null, replacement: null }),
      ),
    ).toBe('OpenAI has deprecated gpt-4o-mini-tts. No shutdown date is announced yet.');
  });

  it('describes a redirect with no date, a past date and a future date', () => {
    const gemini = {
      provider_name: 'Gemini API',
      model: 'gemini-2.0-flash',
      outcome: 'redirected' as const,
      replacement: null,
    };

    expect(
      deprecationSentence(deprecation({ ...gemini, level: 'redirected', shutdown_on: null })),
    ).toBe('Gemini API now routes calls for gemini-2.0-flash to a newer model.');
    expect(
      deprecationSentence(
        deprecation({ ...gemini, level: 'redirected', shutdown_on: '2026-09-01' }),
      ),
    ).toBe(
      'Gemini API has routed calls for gemini-2.0-flash to a newer model since September 1, 2026.',
    );
    expect(
      deprecationSentence(deprecation({ ...gemini, level: 'imminent', shutdown_on: '2026-12-09' })),
    ).toBe(
      'Gemini API will route calls for gemini-2.0-flash to a newer model from December 9, 2026.',
    );
  });
});
