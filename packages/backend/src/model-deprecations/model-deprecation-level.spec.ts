import {
  daysBetween,
  deprecationLevel,
  describeDeprecation,
  utcDay,
} from './model-deprecation-level';
import type { CatalogModel } from './model-deprecation.types';

const TODAY = '2026-11-27';

describe('utcDay', () => {
  it('uses the UTC date, whatever the local time zone says', () => {
    expect(utcDay(new Date('2026-11-27T23:59:59Z'))).toBe('2026-11-27');
    expect(utcDay(new Date('2026-11-28T00:00:00+02:00'))).toBe('2026-11-27');
  });
});

describe('daysBetween', () => {
  it('counts whole days, across month and year ends', () => {
    expect(daysBetween('2026-11-27', '2026-11-27')).toBe(0);
    expect(daysBetween('2026-11-27', '2026-12-09')).toBe(12);
    expect(daysBetween('2026-12-31', '2027-01-06')).toBe(6);
    expect(daysBetween('2026-11-27', '2026-10-01')).toBe(-57);
  });
});

describe('deprecationLevel', () => {
  const level = (outcome: CatalogModel['outcome'], shutdown_on: string | null, imminent = 30) =>
    deprecationLevel({ outcome, shutdown_on }, TODAY, imminent);

  it('is deprecated without a shutdown date when calls will fail', () => {
    expect(level('fails', null)).toEqual({ level: 'deprecated', daysUntilShutdown: null });
  });

  it('is redirected without a shutdown date when the provider reroutes calls', () => {
    expect(level('redirected', null)).toEqual({ level: 'redirected', daysUntilShutdown: null });
  });

  it('is retired from the shutdown day on when calls fail', () => {
    expect(level('fails', TODAY)).toEqual({ level: 'retired', daysUntilShutdown: 0 });
    expect(level('fails', '2026-10-01')).toEqual({ level: 'retired', daysUntilShutdown: -57 });
  });

  it('is redirected from the shutdown day on when the provider reroutes calls', () => {
    expect(level('redirected', TODAY).level).toBe('redirected');
    expect(level('redirected', '2026-11-26').level).toBe('redirected');
  });

  it('is imminent up to and including the last day of the window', () => {
    expect(level('fails', '2026-11-28')).toEqual({ level: 'imminent', daysUntilShutdown: 1 });
    expect(level('fails', '2026-12-27')).toEqual({ level: 'imminent', daysUntilShutdown: 30 });
    expect(level('redirected', '2026-12-09').level).toBe('imminent');
  });

  it('is scheduled past the window', () => {
    expect(level('fails', '2026-12-28')).toEqual({ level: 'scheduled', daysUntilShutdown: 31 });
    expect(level('redirected', '2027-06-01').level).toBe('scheduled');
  });

  it('follows the catalogue window, including a window of zero days', () => {
    expect(level('fails', '2026-12-09', 7).level).toBe('scheduled');
    expect(level('fails', '2026-11-28', 0).level).toBe('scheduled');
  });
});

describe('describeDeprecation', () => {
  it('carries the catalogue fields next to the computed level', () => {
    const entry: CatalogModel = {
      provider: 'openai',
      model: 'gpt-4o-mini-tts',
      outcome: 'fails',
      announced_on: null,
      shutdown_on: '2027-01-06',
      replacement: 'Move to gpt-realtime-2.1-mini, recommended by OpenAI.',
      url: 'https://manifest.build/models/openai/gpt-4o-mini-tts/',
    };

    expect(describeDeprecation(entry, 'OpenAI', TODAY, 30)).toEqual({
      level: 'scheduled',
      outcome: 'fails',
      shutdown_on: '2027-01-06',
      announced_on: null,
      days_until_shutdown: 40,
      replacement: 'Move to gpt-realtime-2.1-mini, recommended by OpenAI.',
      url: 'https://manifest.build/models/openai/gpt-4o-mini-tts/',
      provider_name: 'OpenAI',
    });
  });
});
