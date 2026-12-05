import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { Cron, CronExpression } from '@nestjs/schedule';
import { InstallIdService } from './install-id.service';
import { PayloadBuilderService } from './payload-builder.service';
import { buildTelemetryConfig, TELEMETRY_DOCS_URL, type TelemetryConfig } from './telemetry.config';

const TWENTY_FOUR_HOURS_MS = 24 * 60 * 60 * 1000;
/** An install that has never reported sends its first report this long after boot. */
export const FIRST_SEND_DELAY_MS = 60 * 1000;
const SEND_TIMEOUT_MS = 10 * 1000;

/**
 * Drives the telemetry send for self-hosted installs: a first report one
 * minute after boot, then one report per 24h.
 *
 * Opt-out: `MANIFEST_TELEMETRY_DISABLED=1` silences all outbound traffic.
 * Dev safety: when `NODE_ENV !== 'production'` the sender is also silent, so
 * local development and tests never report.
 *
 * The cron ticks hourly (not daily) so restarts don't skip windows — each
 * tick fires only when 24h have elapsed since `last_sent_at`.
 *
 * An install that has never reported does not wait for the cron: a one-off
 * timer sends its first report a minute after boot, so an install that only
 * runs for an hour is still counted. Installs that already reported keep
 * their 24h schedule, which also keeps them clear of the ingest's
 * one-report-per-23h rule.
 */
@Injectable()
export class TelemetryService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(TelemetryService.name);
  private readonly config: TelemetryConfig = buildTelemetryConfig();
  private firstSendTimer: ReturnType<typeof setTimeout> | null = null;
  /** True while a send is in flight, so the timer and the cron never overlap. */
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
    if (!install.last_sent_at) this.scheduleFirstSend();
  }

  onModuleDestroy(): void {
    if (this.firstSendTimer) clearTimeout(this.firstSendTimer);
    this.firstSendTimer = null;
  }

  @Cron(CronExpression.EVERY_HOUR)
  async tick(now: Date = new Date()): Promise<void> {
    if (!this.config.enabled || this.sending) return;

    this.sending = true;
    try {
      const install = await this.installIds.getOrCreate();
      if (!this.shouldSend(install.last_sent_at, now)) return;

      const payload = await this.payloadBuilder.build(
        install.install_id,
        this.config.manifestVersion,
      );
      const ok = await this.postPayload(payload);
      if (ok) await this.installIds.markSent(now);
    } finally {
      this.sending = false;
    }
  }

  /**
   * Scheduled without awaiting, and unref'd, so it neither delays boot nor
   * keeps the process alive. If this send fails, the hourly cron retries.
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
    return now.getTime() - new Date(lastSentAt).getTime() >= TWENTY_FOUR_HOURS_MS;
  }

  private async postPayload(payload: unknown): Promise<boolean> {
    try {
      const res = await fetch(this.config.endpoint, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(payload),
        signal: AbortSignal.timeout(SEND_TIMEOUT_MS),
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
