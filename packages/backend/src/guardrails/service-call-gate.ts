import { HttpException, HttpStatus, Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PlanService } from '../billing/plan.service';
import type { TenantContext } from '../common/decorators/tenant-context.decorator';
import { ManifestError } from '../common/errors/manifest-error';
import { getDashboardUrl } from '../routing/proxy/proxy-friendly-response';

/** How many tests an account may run in a minute: each one calls a service outside. */
export const SERVICE_TEST_THROTTLE = { default: { limit: 30, ttl: 60_000 } };

/**
 * A test from the dashboard (of a connection, of a workflow) and a call to
 * `/v1/decisions` reach the services the account connected for real, at
 * whatever address it registered. They are refused under the same plan
 * allowance as the rest of `/v1`, like a Playground run: without this, an
 * account that may not route requests could still send text through the
 * gateway.
 */
@Injectable()
export class ServiceCallGate {
  constructor(
    private readonly plans: PlanService,
    private readonly config: ConfigService,
  ) {}

  /** Throws M204 (a 402) when the account may not route requests. */
  async assertAllowed(ctx: TenantContext): Promise<void> {
    try {
      await this.plans.assertWithinRequestLimit(ctx);
    } catch (error) {
      if (!(error instanceof HttpException) || error.getStatus() !== HttpStatus.PAYMENT_REQUIRED) {
        throw error;
      }
      const upgradeUrl = `${getDashboardUrl(this.config)}/upgrade?reason=requests`;
      throw new ManifestError('M204', HttpStatus.PAYMENT_REQUIRED, { upgradeUrl });
    }
  }
}
