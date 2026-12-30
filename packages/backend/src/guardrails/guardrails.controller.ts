import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  NotFoundException,
  Param,
  Patch,
  Post,
} from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import type { GuardrailConnection, GuardrailTestResult } from 'manifest-shared';
import { TenantCtx, TenantContext } from '../common/decorators/tenant-context.decorator';
import { GuardrailCheckService } from './guardrail-check.service';
import { GuardrailsService } from './guardrails.service';
import { SERVICE_TEST_THROTTLE, ServiceCallGate } from './service-call-gate';

/** A tenant comes with the first key: before that, there is no connection to find. */
function existingTenant(ctx: TenantContext): string {
  if (!ctx.tenantId) throw new NotFoundException('Connection not found');
  return ctx.tenantId;
}

/**
 * Guardrails from the market that the account connected. Bodies are plain
 * objects, checked by the services.
 */
@Controller('api/v1/guardrails')
export class GuardrailsController {
  constructor(
    private readonly guardrails: GuardrailsService,
    private readonly checks: GuardrailCheckService,
    private readonly gate: ServiceCallGate,
  ) {}

  @Get()
  list(@TenantCtx() ctx: TenantContext): Promise<GuardrailConnection[]> {
    return this.guardrails.list(ctx.tenantId);
  }

  @Post()
  create(
    @TenantCtx() ctx: TenantContext,
    @Body() body: Record<string, unknown>,
  ): Promise<GuardrailConnection> {
    if (!ctx.tenantId) throw new BadRequestException('Create a key before connecting a service.');
    return this.guardrails.create(ctx.tenantId, body);
  }

  @Patch(':id')
  update(
    @TenantCtx() ctx: TenantContext,
    @Param('id') id: string,
    @Body() body: Record<string, unknown>,
  ): Promise<GuardrailConnection> {
    return this.guardrails.update(existingTenant(ctx), id, body);
  }

  @Delete(':id')
  async remove(@TenantCtx() ctx: TenantContext, @Param('id') id: string): Promise<{ ok: true }> {
    await this.guardrails.remove(existingTenant(ctx), id);
    return { ok: true };
  }

  /**
   * Runs the guardrail on a sample text, or asks the decision model a question
   * about it. A check that fails answers 200 with `ok: false`.
   */
  @Post(':id/test')
  @HttpCode(200)
  @Throttle(SERVICE_TEST_THROTTLE)
  async test(
    @TenantCtx() ctx: TenantContext,
    @Param('id') id: string,
    @Body() body: Record<string, unknown>,
  ): Promise<GuardrailTestResult> {
    const tenantId = existingTenant(ctx);
    await this.gate.assertAllowed(ctx);
    return this.checks.test(tenantId, id, body);
  }
}
