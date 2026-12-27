import { Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { HttpAdapterHost } from '@nestjs/core';
import * as Sentry from '@sentry/nestjs';
import * as pendingWork from '../common/utils/pending-work';
import { ShutdownService } from './shutdown.service';

jest.mock('@sentry/nestjs', () => ({ flush: jest.fn().mockResolvedValue(true) }));

const closeIdleConnections = jest.fn();
const adapterHost = {
  httpAdapter: { getHttpServer: () => ({ closeIdleConnections }) },
} as unknown as HttpAdapterHost;

/** Build a ShutdownService over a fake ConfigService returning the given values. */
function makeService(values: { shutdownDrainMs?: number; nodeEnv?: string }): ShutdownService {
  const config = {
    get: jest.fn((key: string) => {
      if (key === 'app.shutdownDrainMs') return values.shutdownDrainMs;
      if (key === 'app.nodeEnv') return values.nodeEnv;
      return undefined;
    }),
  } as unknown as ConfigService;
  return new ShutdownService(config, adapterHost);
}

describe('ShutdownService', () => {
  afterEach(() => {
    jest.restoreAllMocks();
    jest.useRealTimers();
    closeIdleConnections.mockClear();
    (Sentry.flush as jest.Mock).mockClear();
  });

  it('is not shutting down before any signal', () => {
    const service = makeService({ shutdownDrainMs: 10000, nodeEnv: 'production' });
    expect(service.isShuttingDown()).toBe(false);
  });

  it('flips isShuttingDown but skips the drain on a programmatic close (no signal)', async () => {
    const service = makeService({ shutdownDrainMs: 10000, nodeEnv: 'production' });
    const logSpy = jest.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined);

    await service.beforeApplicationShutdown();

    expect(service.isShuttingDown()).toBe(true);
    expect(logSpy).not.toHaveBeenCalled();
  });

  it('skips the drain outside production even on a real signal', async () => {
    const service = makeService({ shutdownDrainMs: 10000, nodeEnv: 'development' });
    const logSpy = jest.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined);

    await service.beforeApplicationShutdown('SIGTERM');

    expect(service.isShuttingDown()).toBe(true);
    expect(logSpy).not.toHaveBeenCalled();
  });

  it('skips the drain when the configured window is zero', async () => {
    const service = makeService({ shutdownDrainMs: 0, nodeEnv: 'production' });
    const logSpy = jest.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined);

    await service.beforeApplicationShutdown('SIGTERM');

    expect(service.isShuttingDown()).toBe(true);
    expect(logSpy).not.toHaveBeenCalled();
  });

  it('defaults the drain window to 0 when config returns undefined', async () => {
    const service = makeService({ shutdownDrainMs: undefined, nodeEnv: 'production' });
    const logSpy = jest.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined);

    await service.beforeApplicationShutdown('SIGTERM');

    expect(service.isShuttingDown()).toBe(true);
    expect(logSpy).not.toHaveBeenCalled();
  });

  it('drains for the configured window on a real signal in production', async () => {
    const service = makeService({ shutdownDrainMs: 5, nodeEnv: 'production' });
    const logSpy = jest.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined);
    const setTimeoutSpy = jest.spyOn(global, 'setTimeout');

    await service.beforeApplicationShutdown('SIGTERM');

    expect(service.isShuttingDown()).toBe(true);
    expect(logSpy).toHaveBeenCalledWith(expect.stringContaining('draining for 5ms'));
    expect(setTimeoutSpy).toHaveBeenCalledWith(expect.any(Function), 5);
  });

  it('keeps closing connections as they go idle after a real signal', async () => {
    jest.useFakeTimers();
    const service = makeService({ shutdownDrainMs: 0, nodeEnv: 'production' });

    await service.beforeApplicationShutdown('SIGTERM');
    jest.advanceTimersByTime(250);

    expect(closeIdleConnections).toHaveBeenCalledTimes(2);
  });

  it('leaves connections alone while draining and on a programmatic close', async () => {
    jest.useFakeTimers();
    void makeService({ shutdownDrainMs: 1000, nodeEnv: 'production' }).beforeApplicationShutdown(
      'SIGTERM',
    );
    await makeService({ nodeEnv: 'production' }).beforeApplicationShutdown();
    jest.advanceTimersByTime(900);

    expect(closeIdleConnections).not.toHaveBeenCalled();
  });

  it('waits for request records before the process exits, then flushes Sentry', async () => {
    const service = makeService({});
    const warnSpy = jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    let finishWrite!: () => void;
    void pendingWork.trackPendingWork(new Promise<void>((resolve) => (finishWrite = resolve)));

    const shutdown = service.onApplicationShutdown('SIGTERM');
    await new Promise((resolve) => setImmediate(resolve));
    expect(Sentry.flush).not.toHaveBeenCalled();

    finishWrite();
    await shutdown;
    expect(Sentry.flush).toHaveBeenCalledTimes(1);
    expect(warnSpy).not.toHaveBeenCalled();
  });

  it('says so when records are still being written at the deadline', async () => {
    jest.spyOn(pendingWork, 'settlePendingWork').mockResolvedValue(2);
    const warnSpy = jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);

    await makeService({}).onApplicationShutdown();

    expect(warnSpy).toHaveBeenCalledWith(expect.stringContaining('2 request record(s)'));
    expect(Sentry.flush).not.toHaveBeenCalled();
  });
});
