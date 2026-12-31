import { Body, Controller, Delete, Get, NotFoundException, Param, Post, Put } from '@nestjs/common';
import { TenantCtx, TenantContext } from '../../common/decorators/tenant-context.decorator';
import { CustomProviderService, primaryCustomConnection } from './custom-provider.service';
import { CustomModelSyncService } from './custom-model-sync.service';
import { ProviderService } from '../routing-core/provider.service';
import { ResolveAgentService } from '../routing-core/resolve-agent.service';
import {
  CreateCustomProviderDto,
  ProbeCustomProviderDto,
  UpdateCustomProviderDto,
} from '../dto/custom-provider.dto';
import { AgentNameParamDto } from '../dto/routing.dto';

@Controller('api/v1')
export class CustomProviderController {
  constructor(
    private readonly customProviderService: CustomProviderService,
    private readonly providerService: ProviderService,
    private readonly resolveAgentService: ResolveAgentService,
    private readonly modelSync: CustomModelSyncService,
  ) {}

  private requireTenant(ctx: TenantContext): string {
    if (!ctx.tenantId) throw new NotFoundException('Custom provider not found');
    return ctx.tenantId;
  }

  @Get('providers/custom-providers')
  listForWorkspace(@TenantCtx() ctx: TenantContext) {
    return ctx.tenantId ? this.listForTenant(ctx.tenantId) : [];
  }

  @Post('providers/custom-providers/probe')
  probeForWorkspace(@TenantCtx() ctx: TenantContext, @Body() body: ProbeCustomProviderDto) {
    return this.probeForTenant(this.requireTenant(ctx), body);
  }

  @Put('providers/custom-providers/:id')
  updateForWorkspace(
    @TenantCtx() ctx: TenantContext,
    @Param('id') id: string,
    @Body() body: UpdateCustomProviderDto,
  ) {
    return this.updateForTenant(this.requireTenant(ctx), ctx.userId, id, body);
  }

  @Delete('providers/custom-providers/:id')
  removeForWorkspace(@TenantCtx() ctx: TenantContext, @Param('id') id: string) {
    return this.removeForTenant(this.requireTenant(ctx), ctx.userId, id);
  }

  @Get('routing/:agentName/custom-providers')
  async list(@TenantCtx() ctx: TenantContext, @Param() params: AgentNameParamDto) {
    // Resolve for authz — the tenant must own the agent. Custom providers are
    // tenant-global, so the listing itself is scoped to the tenant, not the agent.
    // allowPlayground: true — the Playground page reads custom providers for the
    // reserved Playground agent; all mutation endpoints remain blocked.
    const agent = await this.resolveAgentService.resolve(ctx.tenantId, params.agentName, {
      allowPlayground: true,
    });
    return this.listForTenant(agent.tenant_id);
  }

  private async listForTenant(tenantId: string) {
    const [providers, tenantProviders] = await Promise.all([
      this.customProviderService.list(tenantId),
      this.providerService.getProviders(tenantId),
    ]);
    if (providers.length === 0) return [];

    return providers.map((cp) => {
      const up = primaryCustomConnection(tenantProviders, CustomProviderService.providerKey(cp.id));
      return {
        id: cp.id,
        name: cp.name,
        alias: cp.alias,
        base_url: cp.base_url,
        api_kind: cp.api_kind,
        has_api_key: !!up?.api_key_encrypted,
        models: cp.models,
        created_at: cp.created_at,
      };
    });
  }

  @Post('routing/:agentName/custom-providers/probe')
  async probe(
    @TenantCtx() ctx: TenantContext,
    @Param('agentName') agentName: string,
    @Body() body: ProbeCustomProviderDto,
  ) {
    // Resolve for authz — the tenant must own the agent before the server
    // probes anything on its behalf.
    const agent = await this.resolveAgentService.resolve(ctx.tenantId, agentName, {
      allowPlayground: true,
    });
    return this.probeForTenant(agent.tenant_id, body);
  }

  private async probeForTenant(tenantId: string, body: ProbeCustomProviderDto) {
    // Edit-mode fallback: the form has no plaintext key when re-opened
    // (list() only exposes has_api_key:bool), so it forwards provider_id
    // and we reuse the stored key. The service only releases it for the
    // provider's own tenant, base URL and api_kind, so the key can't be
    // sent to a different server. A user-typed apiKey always wins.
    const apiKey =
      body.apiKey ??
      (body.provider_id
        ? await this.customProviderService.loadStoredApiKey(
            tenantId,
            body.provider_id,
            body.base_url,
            body.api_kind,
          )
        : undefined);
    const models = await this.customProviderService.probeModels(
      body.base_url,
      apiKey,
      body.api_kind,
      body.provider_name,
    );
    return { models };
  }

  @Post('routing/:agentName/custom-providers')
  async create(
    @TenantCtx() ctx: TenantContext,
    @Param() params: AgentNameParamDto,
    @Body() body: CreateCustomProviderDto,
  ) {
    // allowPlayground: true — creating a custom provider from the Playground page is
    // additive (tenant-global resource); the playground agent is a valid owner context.
    const agent = await this.resolveAgentService.resolve(ctx.tenantId, params.agentName, {
      allowPlayground: true,
    });
    const cp = await this.customProviderService.create(agent.tenant_id, body, ctx.userId);
    this.modelSync.noteListed(cp);
    const provKey = CustomProviderService.providerKey(cp.id);
    const up = (await this.providerService.getProviders(agent.tenant_id)).find(
      (u) => u.provider === provKey,
    );

    return {
      id: cp.id,
      name: cp.name,
      alias: cp.alias,
      base_url: cp.base_url,
      api_kind: cp.api_kind,
      has_api_key: !!up?.api_key_encrypted,
      models: cp.models,
      created_at: cp.created_at,
    };
  }

  @Put('routing/:agentName/custom-providers/:id')
  async update(
    @TenantCtx() ctx: TenantContext,
    @Param('agentName') agentName: string,
    @Param('id') id: string,
    @Body() body: UpdateCustomProviderDto,
  ) {
    const agent = await this.resolveAgentService.resolve(ctx.tenantId, agentName, {
      allowPlayground: true,
    });
    return this.updateForTenant(agent.tenant_id, ctx.userId, id, body);
  }

  private async updateForTenant(
    tenantId: string,
    userId: TenantContext['userId'],
    id: string,
    body: UpdateCustomProviderDto,
  ) {
    const cp = await this.customProviderService.update(id, tenantId, body, userId);
    this.modelSync.noteListed(cp);
    const provKey = CustomProviderService.providerKey(cp.id);
    const up = (await this.providerService.getProviders(tenantId)).find(
      (u) => u.provider === provKey,
    );

    return {
      id: cp.id,
      name: cp.name,
      alias: cp.alias,
      base_url: cp.base_url,
      api_kind: cp.api_kind,
      has_api_key: !!up?.api_key_encrypted,
      models: cp.models,
      created_at: cp.created_at,
    };
  }

  @Delete('routing/:agentName/custom-providers/:id')
  async remove(
    @TenantCtx() ctx: TenantContext,
    @Param('agentName') agentName: string,
    @Param('id') id: string,
  ) {
    const agent = await this.resolveAgentService.resolve(ctx.tenantId, agentName, {
      allowPlayground: true,
    });
    return this.removeForTenant(agent.tenant_id, ctx.userId, id);
  }

  private async removeForTenant(tenantId: string, userId: TenantContext['userId'], id: string) {
    await this.customProviderService.remove(tenantId, id, userId);
    return { ok: true };
  }
}
