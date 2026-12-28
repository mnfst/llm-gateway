import { HttpException, HttpStatus, Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PlanService } from '../billing/plan.service';
import { TenantContext } from '../common/decorators/tenant-context.decorator';
import { formatManifestError } from '../common/errors/error-codes';
import { getDashboardUrl } from '../routing/proxy/proxy-friendly-response';

/**
 * A Playground run is a routed request like any other: it is refused under the
 * same plan allowance as `/v1`. Without this, an account with no subscription
 * could send unlimited requests through the dashboard, to any provider URL it
 * registered.
 */
@Injectable()
export class PlaygroundPlanGate {
  constructor(
    private readonly planService: PlanService,
    private readonly config: ConfigService,
  ) {}

  /** The M204 message the run is refused with, or null when it may go on. */
  async refusal(ctx: TenantContext): Promise<string | null> {
    try {
      await this.planService.assertWithinRequestLimit(ctx);
      return null;
    } catch (err) {
      if (err instanceof HttpException && err.getStatus() === HttpStatus.PAYMENT_REQUIRED) {
        const upgradeUrl = `${getDashboardUrl(this.config)}/upgrade?reason=requests`;
        return formatManifestError('M204', { upgradeUrl });
      }
      throw err;
    }
  }
}
