import {
  BadRequestException,
  Controller,
  Get,
  Post,
  Patch,
  Delete,
  Query,
  Param,
  Body,
  Logger,
} from '@nestjs/common';
import { TenantCtx, TenantContext } from '../common/decorators/tenant-context.decorator';
import {
  NotificationRulesService,
  type RuleTargetFilter,
} from './services/notification-rules.service';
import { NotificationLogService } from './services/notification-log.service';
import { EmailProviderConfigService } from './services/email-provider-config.service';
import { NotificationCronService } from './services/notification-cron.service';
import { CreateNotificationRuleDto, UpdateNotificationRuleDto } from './dto/notification-rule.dto';
import {
  SetEmailProviderDto,
  TestEmailProviderDto,
  TestSavedEmailProviderDto,
} from './dto/set-email-provider.dto';
import { SetNotificationEmailDto } from './dto/set-notification-email.dto';

@Controller('api/v1/notifications')
export class NotificationsController {
  private readonly logger = new Logger(NotificationsController.name);

  constructor(
    private readonly rulesService: NotificationRulesService,
    private readonly notificationLog: NotificationLogService,
    private readonly emailProviderConfigService: EmailProviderConfigService,
    private readonly cronService: NotificationCronService,
  ) {}

  @Get('email-provider')
  async getEmailProvider(@TenantCtx() ctx: TenantContext) {
    const config = await this.emailProviderConfigService.getConfig(ctx.tenantId);
    return config ?? { configured: false };
  }

  @Post('email-provider/test')
  async testEmailProvider(@TenantCtx() _ctx: TenantContext, @Body() body: TestEmailProviderDto) {
    return this.emailProviderConfigService.testConfig(
      { provider: body.provider, apiKey: body.apiKey, domain: body.domain },
      body.to,
    );
  }

  @Post('email-provider/test-saved')
  async testSavedEmailProvider(
    @TenantCtx() ctx: TenantContext,
    @Body() body: TestSavedEmailProviderDto,
  ) {
    return this.emailProviderConfigService.testSavedConfig(ctx.tenantId, body.to);
  }

  @Post('email-provider')
  async setEmailProvider(@TenantCtx() ctx: TenantContext, @Body() body: SetEmailProviderDto) {
    return this.emailProviderConfigService.upsert(ctx, body);
  }

  @Delete('email-provider')
  async removeEmailProvider(@TenantCtx() ctx: TenantContext) {
    await this.emailProviderConfigService.remove(ctx.tenantId);
    return { ok: true };
  }

  @Get('notification-email')
  async getNotificationEmail(@TenantCtx() ctx: TenantContext) {
    const email = await this.emailProviderConfigService.getNotificationEmail(ctx.tenantId);
    return { email };
  }

  @Post('notification-email')
  async setNotificationEmail(
    @TenantCtx() ctx: TenantContext,
    @Body() body: SetNotificationEmailDto,
  ) {
    await this.emailProviderConfigService.setNotificationEmail(ctx.tenantId, body.email);
    return { saved: true };
  }

  @Post('trigger-check')
  async triggerCheck(@TenantCtx() ctx: TenantContext) {
    this.logger.log('Manual notification check triggered');
    const triggered = await this.cronService.checkThresholds(ctx.tenantId ?? undefined);
    return { triggered, message: `${triggered} notification(s) triggered` };
  }

  @Get('logs')
  async getLogs(
    @TenantCtx() ctx: TenantContext,
    @Query('agent_name') agentName?: string,
    @Query('label_name') labelName?: string,
    @Query('label_value') labelValue?: string,
  ) {
    const target = readTargetQuery(agentName, labelName, labelValue);
    if (target.labelName !== undefined) {
      return this.notificationLog.getLogsForLabel(
        ctx.tenantId,
        target.labelName,
        target.labelValue!,
      );
    }
    return this.notificationLog.getLogsForAgent(ctx.tenantId, agentName as string);
  }

  /** The label limits that can block a key's requests, shown read-only on its Limits tab. */
  @Get('label-rules')
  async listLabelRulesForKey(
    @TenantCtx() ctx: TenantContext,
    @Query('agent_name') agentName?: string,
  ) {
    if (!agentName) throw new BadRequestException('Send agent_name.');
    return this.rulesService.listLabelRulesForKey(ctx.tenantId, agentName);
  }

  @Get()
  async listRules(
    @TenantCtx() ctx: TenantContext,
    @Query('agent_name') agentName?: string,
    @Query('label_name') labelName?: string,
    @Query('label_value') labelValue?: string,
  ) {
    return this.rulesService.listRules(
      ctx.tenantId,
      readTargetQuery(agentName, labelName, labelValue),
    );
  }

  @Post()
  async createRule(@Body() dto: CreateNotificationRuleDto, @TenantCtx() ctx: TenantContext) {
    return this.rulesService.createRule(ctx.tenantId, dto);
  }

  @Patch(':id')
  async updateRule(
    @Param('id') id: string,
    @Body() dto: UpdateNotificationRuleDto,
    @TenantCtx() ctx: TenantContext,
  ) {
    return this.rulesService.updateRule(ctx.tenantId, id, dto);
  }

  @Delete(':id')
  async deleteRule(@Param('id') id: string, @TenantCtx() ctx: TenantContext) {
    await this.rulesService.deleteRule(ctx.tenantId, id);
    return { deleted: true };
  }
}

/**
 * The target of a list or log query: ?agent_name=, or ?label_name= with
 * ?label_value=. Mixing them, or half a label pair, is a 400.
 */
function readTargetQuery(
  agentName: string | undefined,
  labelName: string | undefined,
  labelValue: string | undefined,
): RuleTargetFilter {
  const hasLabel = labelName !== undefined || labelValue !== undefined;
  if (agentName !== undefined && hasLabel) {
    throw new BadRequestException('Send agent_name, or label_name with label_value, not both.');
  }
  if (!hasLabel) return { agentName };
  if (labelName === undefined || labelValue === undefined) {
    throw new BadRequestException('Send label_name with label_value.');
  }
  return { labelName, labelValue };
}
