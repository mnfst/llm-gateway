import { Injectable, Logger } from '@nestjs/common';
import { isSelfHosted } from '../common/utils/detect-self-hosted';
import { InstallIdService } from '../telemetry/install-id.service';
import { buildTelemetryConfig } from '../telemetry/telemetry.config';
import { CompleteDiscoveryDto } from './dto/complete-discovery.dto';

const DEFAULT_DISCOVERY_ENDPOINT = 'https://blue.manifest.build/v1/self-hosted/discovery';
const DISCOVERY_SYNC_TIMEOUT_MS = 10_000;

@Injectable()
export class DiscoverySyncService {
  private readonly logger = new Logger(DiscoverySyncService.name);

  constructor(private readonly installIds: InstallIdService) {}

  async submit(submission: CompleteDiscoveryDto): Promise<void> {
    if (!isSelfHosted() || process.env['NODE_ENV'] !== 'production') return;
    if (!hasContent(submission)) return;

    try {
      const endpoint = process.env['DISCOVERY_ENDPOINT']?.trim() || DEFAULT_DISCOVERY_ENDPOINT;
      const installId = await this.reportingInstallId();
      const response = await fetch(endpoint, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(installId ? { ...submission, installId } : submission),
        signal: AbortSignal.timeout(DISCOVERY_SYNC_TIMEOUT_MS),
      });
      if (!response.ok) {
        this.logger.warn(`Discovery sync returned ${response.status}`);
      }
    } catch (error) {
      this.logger.warn(`Discovery sync failed: ${String(error)}`);
    }
  }

  /**
   * The anonymous telemetry install id, so Peacock can read the answers next
   * to this install's daily usage report. Only when telemetry is on: with
   * `MANIFEST_TELEMETRY_DISABLED=1` the install sends no report, and the
   * survey goes out unlinked. A failure to read the id never blocks the survey.
   */
  private async reportingInstallId(): Promise<string | null> {
    if (!buildTelemetryConfig().enabled) return null;
    try {
      const { install_id } = await this.installIds.getOrCreate();
      return install_id;
    } catch (error) {
      this.logger.warn(`Discovery sync without install id: ${String(error)}`);
      return null;
    }
  }
}

function hasContent(submission: CompleteDiscoveryDto): boolean {
  return Object.values(submission).some(
    (value) => typeof value === 'string' && value.trim().length > 0,
  );
}
