import { Body, Controller, HttpCode, Post, Req, UseGuards } from '@nestjs/common';
import { IsArray, IsNotEmpty, IsOptional, IsString, ValidateNested } from 'class-validator';
import { Type } from 'class-transformer';
import { Request } from 'express';
import { Public } from '../../common/decorators/public.decorator';
import { AgentKeyAuthGuard } from '../../otlp/guards/agent-key-auth.guard';
import { IngestionContext } from '../../otlp/interfaces/ingestion-context.interface';
import { ResolveService } from './resolve.service';
import { ProviderService } from '../routing-core/provider.service';
import { ResolveRequestDto } from '../dto/resolve-request.dto';
import { ResolveResponse } from '../dto/resolve-response';

export class SubscriptionProviderItem {
  @IsString()
  @IsNotEmpty()
  provider!: string;

  @IsString()
  @IsOptional()
  token?: string;
}

export class RegisterSubscriptionsDto {
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => SubscriptionProviderItem)
  providers!: SubscriptionProviderItem[];
}

@Controller('api/v1/routing')
@Public()
@UseGuards(AgentKeyAuthGuard)
export class ResolveController {
  constructor(
    private readonly resolveService: ResolveService,
    private readonly providerService: ProviderService,
  ) {}

  @Post('resolve')
  @HttpCode(200)
  async resolve(
    @Body() body: ResolveRequestDto,
    @Req() req: Request & { ingestionContext: IngestionContext },
  ): Promise<ResolveResponse> {
    const { agentId, tenantId } = req.ingestionContext;
    return this.resolveService.resolve(
      agentId,
      tenantId,
      body.messages as { role: string; content?: unknown; [k: string]: unknown }[],
      body.tools,
      body.tool_choice,
      body.max_tokens,
      body.recentTiers,
      body.specificity,
    );
  }

  @Post('subscription-providers')
  @HttpCode(200)
  async registerSubscriptions(
    @Body() body: RegisterSubscriptionsDto,
    @Req() req: Request & { ingestionContext: IngestionContext },
  ): Promise<{ registered: number }> {
    // tenantId scopes the provider rows; userId is audit-only attribution.
    const { agentId, tenantId, userId } = req.ingestionContext;
    let registered = 0;

    for (const item of body.providers) {
      // A custom provider only takes API keys, connected by whoever manages it.
      if (item.provider.toLowerCase().startsWith('custom:')) continue;
      let isNew: boolean;
      if (item.token) {
        const allowed = await this.providerService.agentMayReportSubscriptionToken(
          agentId,
          tenantId,
          item.provider,
        );
        if (!allowed) continue;
        const result = await this.providerService.upsertProvider(
          agentId,
          tenantId,
          item.provider,
          item.token,
          'subscription',
          undefined,
          undefined,
          userId,
        );
        isNew = result.isNew;
      } else {
        const result = await this.providerService.registerSubscriptionProvider(
          agentId,
          tenantId,
          item.provider,
          userId,
        );
        isNew = result.isNew;
      }
      if (isNew) {
        registered++;
      }
    }

    return { registered };
  }
}
