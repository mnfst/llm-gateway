import { Logger } from '@nestjs/common';
import { CATALOG_FIXTURE_TEXT, FIXTURE_NOW } from './catalog-fixture.spec';
import { ModelDeprecationCatalogService } from './model-deprecation-catalog.service';

const ok = (body: string = CATALOG_FIXTURE_TEXT, headers: Record<string, string> = {}) =>
  new Response(body, { status: 200, headers });
const notModified = () => new Response(null, { status: 304 });

describe('ModelDeprecationCatalogService scheduling and lookups', () => {
  let fetchSpy: jest.SpiedFunction<typeof fetch>;
  let service: ModelDeprecationCatalogService;

  beforeEach(() => {
    delete process.env.MODEL_DEPRECATIONS_URL;
    delete process.env.MODEL_DEPRECATIONS_DISABLED;
    fetchSpy = jest.spyOn(globalThis, 'fetch');
    jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    jest.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined);
    service = new ModelDeprecationCatalogService();
  });

  afterEach(() => {
    jest.restoreAllMocks();
    jest.useRealTimers();
    delete process.env.MODEL_DEPRECATIONS_URL;
    delete process.env.MODEL_DEPRECATIONS_DISABLED;
  });

  describe('onModuleInit', () => {
    it('starts a refresh without waiting for it', async () => {
      let release!: (response: Response) => void;
      fetchSpy.mockReturnValue(new Promise<Response>((resolve) => (release = resolve)));

      expect(service.onModuleInit()).toBeUndefined();
      expect(fetchSpy).toHaveBeenCalledTimes(1);
      expect(service.hasData()).toBe(false);

      release(ok());
      await service.refreshCatalog();
      expect(service.hasData()).toBe(true);
    });
  });

  describe('scheduledRefresh', () => {
    it('fetches when nothing was ever confirmed', async () => {
      fetchSpy.mockResolvedValue(ok());

      await service.scheduledRefresh();

      expect(fetchSpy).toHaveBeenCalledTimes(1);
    });

    it('retries on the next tick after a failure', async () => {
      fetchSpy.mockRejectedValueOnce(new Error('down'));
      fetchSpy.mockResolvedValueOnce(ok());

      await service.scheduledRefresh();
      await service.scheduledRefresh();

      expect(fetchSpy).toHaveBeenCalledTimes(2);
      expect(service.hasData()).toBe(true);
    });

    it('skips while the copy was confirmed less than 23 hours ago, then refreshes', async () => {
      jest.useFakeTimers({ now: new Date('2026-11-27T10:00:00Z') });
      fetchSpy.mockImplementation(async () => ok());

      await service.scheduledRefresh();
      jest.setSystemTime(new Date('2026-11-28T08:59:00Z'));
      await service.scheduledRefresh();
      expect(fetchSpy).toHaveBeenCalledTimes(1);

      jest.setSystemTime(new Date('2026-11-28T09:23:00Z'));
      await service.scheduledRefresh();
      expect(fetchSpy).toHaveBeenCalledTimes(2);
    });

    it('counts a 304 as a confirmation', async () => {
      jest.useFakeTimers({ now: new Date('2026-11-27T10:00:00Z') });
      fetchSpy.mockResolvedValueOnce(ok(CATALOG_FIXTURE_TEXT, { etag: '"v1"' }));
      fetchSpy.mockResolvedValueOnce(notModified());

      await service.scheduledRefresh();
      jest.setSystemTime(new Date('2026-11-28T10:23:00Z'));
      await service.scheduledRefresh();
      jest.setSystemTime(new Date('2026-11-28T11:23:00Z'));
      await service.scheduledRefresh();

      expect(fetchSpy).toHaveBeenCalledTimes(2);
    });
  });

  describe('find', () => {
    beforeEach(async () => {
      fetchSpy.mockResolvedValue(ok());
      await service.refreshCatalog();
    });

    it('describes a deprecated model with its level on the given day', () => {
      expect(service.find('openai', 'gpt-4o', FIXTURE_NOW)).toEqual({
        level: 'imminent',
        outcome: 'fails',
        shutdown_on: '2026-12-09',
        announced_on: '2026-06-01',
        days_until_shutdown: 12,
        replacement: 'Move to gpt-5.1, recommended by OpenAI.',
        url: 'https://manifest.build/models/openai/gpt-4o/',
        provider_name: 'OpenAI',
      });
    });

    it.each([
      ['openai', 'gpt-4o-mini-tts', 'scheduled'],
      ['openai', 'gpt-3.5-turbo-instruct', 'deprecated'],
      ['anthropic', 'claude-sonnet-4-5-20250929', 'retired'],
      ['google', 'gemini-2.0-flash', 'redirected'],
    ])('finds %s %s as %s', (provider, model, level) => {
      expect(service.find(provider, model, FIXTURE_NOW)?.level).toBe(level);
    });

    it('moves a model from imminent to retired as the days pass', () => {
      expect(service.find('openai', 'gpt-4o', new Date('2026-12-08T23:59:59Z'))?.level).toBe(
        'imminent',
      );
      expect(service.find('openai', 'gpt-4o', new Date('2026-12-09T00:00:00Z'))?.level).toBe(
        'retired',
      );
    });

    it('uses the current date by default', () => {
      jest.useFakeTimers({ now: new Date('2027-01-01T00:00:00Z') });

      expect(service.find('openai', 'gpt-4o')?.level).toBe('retired');
    });

    it('returns null for a model the catalogue does not list', () => {
      expect(service.find('openai', 'gpt-5.1', FIXTURE_NOW)).toBeNull();
      expect(service.find('anthropic', 'gpt-4o', FIXTURE_NOW)).toBeNull();
    });
  });
});
