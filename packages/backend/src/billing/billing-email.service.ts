import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { getBillingAppUrl, sendPlanUsageEmail } from './billing-email-sender';
import type { PlanUsageEmailProps } from './emails/billing-plan-email';

@Injectable()
export class BillingEmailService {
  private readonly logger = new Logger(BillingEmailService.name);
  private readonly fromEmail: string;

  constructor(private readonly configService: ConfigService) {
    this.fromEmail =
      this.configService.get<string>('app.emailFrom') ||
      this.configService.get<string>('app.notificationFromEmail', 'noreply@manifest.build');
  }

  getAppUrl(): string {
    return getBillingAppUrl(this.configService.get<string>('app.betterAuthUrl', ''));
  }

  async sendPlanUsageEmail(
    to: string,
    props: Omit<PlanUsageEmailProps, 'appUrl'>,
  ): Promise<boolean> {
    const sent = await sendPlanUsageEmail(
      to,
      {
        ...props,
        appUrl: this.getAppUrl(),
      },
      this.fromEmail,
    );
    if (!sent) this.logger.warn(`Failed to send billing usage email to ${to}`);
    return sent;
  }
}
