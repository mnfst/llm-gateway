import { Logger } from '@nestjs/common';
import { FIRST_SEND_DELAY_MS, TelemetryService } from './telemetry.service';
import type { InstallIdService } from './install-id.service';
import type { PayloadBuilderService } from './payload-builder.service';
import type { TelemetryPayloadV1 } from './dto/telemetry-payload';

function makeService(overrides?: { enabled?: boolean; endpoint?: string }): {
  service: TelemetryService;
  install: { getOrCreate: jest.Mock; markSent: jest.Mock };
  payloadBuilder: { build: jest.Mock };
} {
  const install = {
    getOrCreate: jest.fn(),
    markSent: jest.fn().mockResolvedValue(undefined),
  };
  const payloadBuilder = {
    build: jest.fn<Promise<TelemetryPayloadV1>, [string, string]>(),
  };

  const service = new TelemetryService(
    install as unknown as InstallIdService,
    payloadBuilder as unknown as PayloadBuilderService,
  );
  // Override the frozen config captured at construction time
  (
    service as unknown as {
      config: { enabled: boolean; endpoint: string; manifestVersion: string };
    }
  ).config = {
    enabled: overrides?.enabled ?? true,
    endpoint: overrides?.endpoint ?? 'http://ingest.test/v1/report',
    manifestVersion: '9.9.9',
  };
  return { service, install, payloadBuilder };
}

const baseInstall = {
  id: 'singleton',
  install_id: 'inst-1',
  created_at: '2026-04-01T00:00:00',
  first_send_at: '2026-04-01T00:00:00',
  last_sent_at: null as string | null,
};

function payloadStub(overrides: Partial<TelemetryPayloadV1> = {}): TelemetryPayloadV1 {
  return {
    schema_version: 1,
    install_id: 'inst-1',
    manifest_version: '9.9.9',
    messages_total: 0,
    messages_by_provider: {},
    messages_by_tier: {},
    messages_by_auth_type: {},
    tokens_input_total: 0,
    tokens_output_total: 0,
    agents_total: 0,
    agents_by_platform: {},
    platform: 'linux',
    arch: 'x64',
    ...overrides,
  };
}

describe('TelemetryService', () => {
  let fetchSpy: jest.SpyInstance;

  beforeEach(() => {
    fetchSpy = jest.spyOn(global, 'fetch');
  });

  afterEach(() => {
    fetchSpy.mockRestore();
    jest.restoreAllMocks();
  });

  describe('onModuleInit', () => {
    beforeEach(() => {
      jest.useFakeTimers();
    });

    afterEach(() => {
      jest.useRealTimers();
    });

    it('logs a short message and returns early when disabled', async () => {
      const { service, install } = makeService({ enabled: false });

      await service.onModuleInit();

      expect(install.getOrCreate).not.toHaveBeenCalled();
      expect(jest.getTimerCount()).toBe(0);
    });

    it('ensures the install row exists and logs the install ID when enabled', async () => {
      const { service, install } = makeService();
      install.getOrCreate.mockResolvedValue(baseInstall);

      await service.onModuleInit();

      expect(install.getOrCreate).toHaveBeenCalledTimes(1);
    });

    it('sends the first report one minute after boot when the install never sent', async () => {
      const { service, install } = makeService();
      install.getOrCreate.mockResolvedValue(baseInstall);
      const tick = jest.spyOn(service, 'tick').mockResolvedValue(undefined);

      await service.onModuleInit();

      await jest.advanceTimersByTimeAsync(FIRST_SEND_DELAY_MS - 1);
      expect(tick).not.toHaveBeenCalled();

      await jest.advanceTimersByTimeAsync(1);
      expect(tick).toHaveBeenCalledTimes(1);
      expect(jest.getTimerCount()).toBe(0);
    });

    it('leaves the first report to the timer: a cron tick before it fires sends nothing', async () => {
      const { service, install, payloadBuilder } = makeService();
      install.getOrCreate.mockResolvedValue(baseInstall);
      payloadBuilder.build.mockResolvedValue(payloadStub());
      fetchSpy.mockResolvedValue(new Response('{}', { status: 200 }));
      await service.onModuleInit();

      // The hourly cron fires 5 seconds after boot.
      await jest.advanceTimersByTimeAsync(5_000);
      await service.tick();
      expect(fetchSpy).not.toHaveBeenCalled();

      // The timer then sends the first report itself, one minute after boot.
      await jest.advanceTimersByTimeAsync(FIRST_SEND_DELAY_MS - 5_000);
      expect(fetchSpy).toHaveBeenCalledTimes(1);
      expect(install.markSent).toHaveBeenCalledTimes(1);
    });

    it('hands retries back to the cron when the first send fails', async () => {
      const { service, install, payloadBuilder } = makeService();
      install.getOrCreate.mockResolvedValue(baseInstall);
      payloadBuilder.build.mockResolvedValue(payloadStub());
      fetchSpy.mockRejectedValueOnce(new Error('offline'));
      await service.onModuleInit();
      await jest.advanceTimersByTimeAsync(FIRST_SEND_DELAY_MS);
      expect(install.markSent).not.toHaveBeenCalled();

      fetchSpy.mockResolvedValue(new Response('{}', { status: 200 }));
      await service.tick();

      expect(fetchSpy).toHaveBeenCalledTimes(2);
      expect(install.markSent).toHaveBeenCalledTimes(1);
    });

    it('schedules nothing when the install already sent a report', async () => {
      const { service, install } = makeService();
      install.getOrCreate.mockResolvedValue({
        ...baseInstall,
        last_sent_at: '2026-04-19T00:00:00.000Z',
      });

      await service.onModuleInit();

      expect(jest.getTimerCount()).toBe(0);
    });

    it('logs a warning instead of throwing when the first send fails', async () => {
      const { service, install } = makeService();
      install.getOrCreate.mockResolvedValue(baseInstall);
      jest.spyOn(service, 'tick').mockRejectedValue(new Error('db down'));
      const warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);

      await service.onModuleInit();
      await jest.advanceTimersByTimeAsync(FIRST_SEND_DELAY_MS);

      expect(warn).toHaveBeenCalledWith(expect.stringContaining('db down'));
    });
  });

  describe('onModuleDestroy', () => {
    beforeEach(() => {
      jest.useFakeTimers();
    });

    afterEach(() => {
      jest.useRealTimers();
    });

    it('cancels the pending first send', async () => {
      const { service, install } = makeService();
      install.getOrCreate.mockResolvedValue(baseInstall);
      const tick = jest.spyOn(service, 'tick').mockResolvedValue(undefined);
      await service.onModuleInit();

      service.onModuleDestroy();
      await jest.advanceTimersByTimeAsync(FIRST_SEND_DELAY_MS);

      expect(jest.getTimerCount()).toBe(0);
      expect(tick).not.toHaveBeenCalled();
    });

    it('does nothing when no first send is pending', () => {
      const { service } = makeService();

      expect(() => service.onModuleDestroy()).not.toThrow();
    });
  });

  describe('tick', () => {
    it('skips immediately when telemetry is disabled', async () => {
      const { service, install } = makeService({ enabled: false });

      await service.tick();

      expect(install.getOrCreate).not.toHaveBeenCalled();
      expect(fetchSpy).not.toHaveBeenCalled();
    });

    it('sends even when a legacy first_send_at is still in the future', async () => {
      // Rows written by older versions carry a random first_send_at up to
      // 24h ahead. It is no longer read: an install that never sent sends.
      const { service, install, payloadBuilder } = makeService();
      const now = new Date('2026-04-20T12:00:00.000Z');
      const future = new Date('2030-01-01T00:00:00.000Z').toISOString();
      install.getOrCreate.mockResolvedValue({ ...baseInstall, first_send_at: future });
      payloadBuilder.build.mockResolvedValue(payloadStub());
      fetchSpy.mockResolvedValue(new Response('{}', { status: 200 }));

      await service.tick(now);

      expect(fetchSpy).toHaveBeenCalledTimes(1);
      expect(install.markSent).toHaveBeenCalledWith(now);
    });

    it('skips when the last send was a moment ago', async () => {
      const { service, install, payloadBuilder } = makeService();
      const now = new Date('2026-04-20T12:00:00');
      const recent = new Date(now.getTime() - 1000).toISOString();
      install.getOrCreate.mockResolvedValue({
        ...baseInstall,
        first_send_at: '2026-04-01T00:00:00',
        last_sent_at: recent,
      });

      await service.tick(now);

      expect(payloadBuilder.build).not.toHaveBeenCalled();
    });

    it.each([
      ['skips the tick 23h later, even when it fires late', 23 * 60 * 60 * 1000 + 50, false],
      ['sends at the tick 24h later, even when it fires early', 24 * 60 * 60 * 1000 - 50, true],
    ])('%s', async (_label, elapsedMs, sends) => {
      const { service, install, payloadBuilder } = makeService();
      const now = new Date('2026-04-21T12:00:00.000Z');
      install.getOrCreate.mockResolvedValue({
        ...baseInstall,
        last_sent_at: new Date(now.getTime() - elapsedMs).toISOString(),
      });
      payloadBuilder.build.mockResolvedValue(payloadStub());
      fetchSpy.mockResolvedValue(new Response('{}', { status: 200 }));

      await service.tick(now);

      expect(fetchSpy).toHaveBeenCalledTimes(sends ? 1 : 0);
    });

    it('sends when no previous send exists', async () => {
      const { service, install, payloadBuilder } = makeService();
      install.getOrCreate.mockResolvedValue(baseInstall);
      payloadBuilder.build.mockResolvedValue(payloadStub());
      fetchSpy.mockResolvedValue(new Response('{}', { status: 200 }));

      await service.tick(new Date('2026-04-20T00:00:00'));

      expect(fetchSpy).toHaveBeenCalledWith(
        'http://ingest.test/v1/report',
        expect.objectContaining({ method: 'POST' }),
      );
      expect(install.markSent).toHaveBeenCalledTimes(1);
    });

    it('sends again when 24h have elapsed since last send', async () => {
      const { service, install, payloadBuilder } = makeService();
      const now = new Date('2026-04-20T12:00:00');
      const old = new Date(now.getTime() - 25 * 60 * 60 * 1000).toISOString();
      install.getOrCreate.mockResolvedValue({
        ...baseInstall,
        first_send_at: '2026-04-01T00:00:00',
        last_sent_at: old,
      });
      payloadBuilder.build.mockResolvedValue(
        payloadStub({
          messages_total: 1,
          messages_by_provider: { anthropic: 1 },
          messages_by_tier: { simple: 1 },
          messages_by_auth_type: { api_key: 1 },
          tokens_input_total: 10,
          tokens_output_total: 5,
          agents_total: 1,
          agents_by_platform: { openclaw: 1 },
        }),
      );
      fetchSpy.mockResolvedValue(new Response('{}', { status: 200 }));

      await service.tick(now);

      expect(install.markSent).toHaveBeenCalled();
    });

    describe('send time across days', () => {
      const HOUR_MS = 60 * 60 * 1000;

      /**
       * Runs the hourly cron for `days` days after `lastSentAt`, each tick a few
       * milliseconds late like the real scheduler, and returns the moments a
       * report was recorded as sent.
       */
      async function runHourlyTicks(lastSentAt: Date, days: number): Promise<Date[]> {
        const { service, install, payloadBuilder } = makeService();
        let stored = lastSentAt.toISOString();
        install.getOrCreate.mockImplementation(async () => ({
          ...baseInstall,
          last_sent_at: stored,
        }));
        install.markSent.mockImplementation(async (at: Date) => {
          stored = at.toISOString();
        });
        payloadBuilder.build.mockResolvedValue(payloadStub());
        fetchSpy.mockImplementation(async () => new Response('{}', { status: 200 }));

        const firstHour = Math.floor(lastSentAt.getTime() / HOUR_MS) + 1;
        for (let i = 0; i < days * 24; i++) {
          const lateByMs = (i * 37) % 50;
          await service.tick(new Date((firstHour + i) * HOUR_MS + lateByMs));
        }
        return install.markSent.mock.calls.map(([at]) => at as Date);
      }

      it('keeps the daily report on the same hour instead of slipping an hour a day', async () => {
        const sends = await runHourlyTicks(new Date('2026-04-20T09:00:00.020Z'), 7);

        expect(sends).toHaveLength(7);
        expect(new Set(sends.map((at) => at.getUTCHours()))).toEqual(new Set([9]));
        expect(sends.map((at) => at.toISOString().slice(0, 10))).toEqual([
          '2026-04-21',
          '2026-04-22',
          '2026-04-23',
          '2026-04-24',
          '2026-04-25',
          '2026-04-26',
          '2026-04-27',
        ]);
      });

      it('settles on the next full hour after a first report sent off the hour', async () => {
        // The first report leaves a minute after boot, so at any minute.
        const sends = await runHourlyTicks(new Date('2026-04-20T10:37:12.000Z'), 6);

        expect(sends.map((at) => at.toISOString().slice(0, 13))).toEqual([
          '2026-04-21T11',
          '2026-04-22T11',
          '2026-04-23T11',
          '2026-04-24T11',
          '2026-04-25T11',
        ]);
      });

      it('never sends two reports closer than the ingest allows', async () => {
        const sends = await runHourlyTicks(new Date('2026-04-20T23:00:00.049Z'), 10);

        // One report a day, so the gaps below are actually checked.
        expect(sends).toHaveLength(10);
        for (let i = 1; i < sends.length; i++) {
          expect(sends[i].getTime() - sends[i - 1].getTime()).toBeGreaterThan(23 * HOUR_MS);
        }
      });
    });

    it('does not mark sent when the endpoint returns non-2xx', async () => {
      const { service, install, payloadBuilder } = makeService();
      install.getOrCreate.mockResolvedValue(baseInstall);
      payloadBuilder.build.mockResolvedValue(payloadStub());
      fetchSpy.mockResolvedValue(new Response('down', { status: 503 }));

      await service.tick(new Date('2026-04-20T00:00:00'));

      expect(install.markSent).not.toHaveBeenCalled();
    });

    it('sends once when a second tick starts while the first request is in flight', async () => {
      const { service, install, payloadBuilder } = makeService();
      const now = new Date('2026-04-20T00:00:00');
      install.getOrCreate.mockResolvedValue(baseInstall);
      payloadBuilder.build.mockResolvedValue(payloadStub());
      fetchSpy.mockResolvedValue(new Response('{}', { status: 200 }));

      await Promise.all([service.tick(now), service.tick(now)]);

      expect(fetchSpy).toHaveBeenCalledTimes(1);
      expect(install.markSent).toHaveBeenCalledTimes(1);

      // The request settled, so the next daily report goes out as usual.
      install.getOrCreate.mockResolvedValue({ ...baseInstall, last_sent_at: now.toISOString() });
      await service.tick(new Date(now.getTime() + 25 * 60 * 60 * 1000));
      expect(fetchSpy).toHaveBeenCalledTimes(2);
    });

    it('sends once when a second tick starts before the first has recorded its send', async () => {
      const { service, install, payloadBuilder } = makeService();
      const now = new Date('2026-04-20T00:00:00');
      install.getOrCreate.mockResolvedValue(baseInstall);
      payloadBuilder.build.mockResolvedValue(payloadStub());
      fetchSpy.mockResolvedValue(new Response('{}', { status: 200 }));
      let recorded!: () => void;
      install.markSent.mockReturnValue(new Promise<void>((resolve) => (recorded = resolve)));

      const first = service.tick(now);
      await new Promise((resolve) => setImmediate(resolve));
      expect(fetchSpy).toHaveBeenCalledTimes(1);
      expect(install.markSent).toHaveBeenCalledTimes(1);

      // The request is over but `last_sent_at` is not written yet.
      await service.tick(now);
      expect(fetchSpy).toHaveBeenCalledTimes(1);

      recorded();
      await first;
    });

    it('lets the next tick through after a tick that threw', async () => {
      const { service, install, payloadBuilder } = makeService();
      install.getOrCreate.mockRejectedValueOnce(new Error('db down'));
      await expect(service.tick(new Date('2026-04-20T00:00:00'))).rejects.toThrow('db down');

      install.getOrCreate.mockResolvedValue(baseInstall);
      payloadBuilder.build.mockResolvedValue(payloadStub());
      fetchSpy.mockResolvedValue(new Response('{}', { status: 200 }));
      await service.tick(new Date('2026-04-20T01:00:00'));

      expect(fetchSpy).toHaveBeenCalledTimes(1);
    });

    it('swallows fetch errors so the cron never crashes the process', async () => {
      const { service, install, payloadBuilder } = makeService();
      install.getOrCreate.mockResolvedValue(baseInstall);
      payloadBuilder.build.mockResolvedValue(payloadStub());
      fetchSpy.mockRejectedValue(new Error('offline'));

      await expect(service.tick(new Date('2026-04-20T00:00:00'))).resolves.toBeUndefined();

      expect(install.markSent).not.toHaveBeenCalled();
    });
  });
});
