import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { Cron, CronExpression } from '@nestjs/schedule';
import { InstallIdService } from './install-id.service';
import { PayloadBuilderService } from './payload-builder.service';
import { buildTelemetryConfig, TELEMETRY_DOCS_URL, type TelemetryConfig } from './telemetry.config';

/**
 * Minimum time between two reports. The cron ticks hourly and `last_sent_at`
 * is the tick's own time, so the same-hour tick the next day sees 24h give or
 * take a few milliseconds of scheduler lag. A 24h guard skipped that tick
 * whenever it fired a hair early, and the report slipped an hour a day. Half
 * an hour short of a day sits between two ticks: the 23h tick never passes,
 * the 24h tick always does, and reports stay further apart than the ingest's
 * one-report-per-23h rule.
 */
const SEND_INTERVAL_MS = 23.5 * 60 * 60 * 1000;
/** An install that has never reported sends its first report this long after boot. */
export const FIRST_SEND_DELAY_MS = 60 * 1000;

/**
 * Drives the telemetry send for self-hosted installs: a first report one
 * minute after boot, then one report per 24h.
 *
 * Opt-out: `MANIFEST_TELEMETRY_DISABLED=1` silences all outbound traffic.
 * Dev safety: when `NODE_ENV !== 'production'` the sender is also silent, so
 * local development and tests never report.
 *
 * The cron ticks hourly (not daily) so restarts don't skip windows — each
 * tick fires only once `SEND_INTERVAL_MS` has elapsed since `last_sent_at`,
 * which keeps the report on the same hour every day.
 *
 * An install that has never reported does not wait for the cron: a one-off
 * timer sends its first report a minute after boot, so an install that only
 * runs for a few minutes is still counted. While that timer is pending the cron
 * stands down, so the first report never leaves earlier than a minute after
 * boot and is not sent twice. Installs that already reported keep their 24h
 * schedule, which also keeps them clear of the ingest's one-report-per-23h
 * rule.
 */
@Injectable()
export class TelemetryService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(TelemetryService.name);
  private readonly config: TelemetryConfig = buildTelemetryConfig();
  /** Set while the first send is scheduled; the cron skips until it has fired. */
  private firstSendTimer: ReturnType<typeof setTimeout> | null = null;
  /**
   * True while a tick is running, so the first send and a cron tick that
   * overlap cannot both report. It covers the whole tick, down to the write of
   * `last_sent_at`: a tick that starts later reads the row after that write.
   */
  private sending = false;

  constructor(
    private readonly installIds: InstallIdService,
    private readonly payloadBuilder: PayloadBuilderService,
  ) {}

  async onModuleInit(): Promise<void> {
    if (!this.config.enabled) {
      this.logger.log('Anonymous usage telemetry is disabled for this process.');
      return;
    }
    const install = await this.installIds.getOrCreate();
    this.logger.log(
      `Anonymous usage telemetry is enabled. Install ID: ${install.install_id}. ` +
        `To disable: set MANIFEST_TELEMETRY_DISABLED=1. What we send: ${TELEMETRY_DOCS_URL}`,
    );
    if (!install.last_sent_at) {
      this.logger.log(
        'This install has not reported yet: the first report is sent in about a minute.',
      );
      this.scheduleFirstSend();
    }
  }

  onModuleDestroy(): void {
    if (this.firstSendTimer) clearTimeout(this.firstSendTimer);
    this.firstSendTimer = null;
  }

  @Cron(CronExpression.EVERY_HOUR)
  async tick(now: Date = new Date()): Promise<void> {
    if (!this.config.enabled || this.firstSendTimer) return;

    if (this.sending) return;
    this.sending = true;
    try {
      const install = await this.installIds.getOrCreate();
      if (!this.shouldSend(install.last_sent_at, now)) return;

      const payload = await this.payloadBuilder.build(
        install.install_id,
        this.config.manifestVersion,
      );
      if (await this.postPayload(payload)) await this.installIds.markSent(now);
    } finally {
      this.sending = false;
    }
  }

  /**
   * Scheduled without awaiting, and unref'd, so it neither delays boot nor
   * keeps the process alive. The handle is cleared before the send starts:
   * that lets this `tick()` through and hands later ones back to the cron,
   * which retries within the hour if this send fails.
   */
  private scheduleFirstSend(): void {
    this.firstSendTimer = setTimeout(() => {
      this.firstSendTimer = null;
      void this.tick().catch((err) => this.logger.warn(`First telemetry send failed: ${err}`));
    }, FIRST_SEND_DELAY_MS);
    this.firstSendTimer.unref?.();
  }

  private shouldSend(lastSentAt: string | null, now: Date): boolean {
    if (!lastSentAt) return true;
    return now.getTime() - new Date(lastSentAt).getTime() >= SEND_INTERVAL_MS;
  }

  private async postPayload(payload: unknown): Promise<boolean> {
    try {
      const res = await fetch(this.config.endpoint, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(payload),
      });
      if (!res.ok) {
        this.logger.warn(`Telemetry endpoint returned ${res.status}`);
        return false;
      }
      return true;
    } catch (err) {
      this.logger.warn(`Telemetry send failed: ${err}`);
      return false;
    }
  }
}
