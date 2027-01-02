import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Patch,
  Post,
  Put,
  Query,
  UseInterceptors,
} from '@nestjs/common';
import { TenantCtx, TenantContext } from '../common/decorators/tenant-context.decorator';
import { DashboardReadInterceptor } from '../common/interceptors/dashboard-read.interceptor';
import { ResolveAgentService } from '../routing/routing-core/resolve-agent.service';
import {
  CreateMcpServerDto,
  McpToolCallsQueryDto,
  SetMcpAccessDto,
  UpdateMcpServerDto,
} from './dto/mcp-server.dto';
import { McpAccessService } from './mcp-access.service';
import { McpServersService } from './mcp-servers.service';
import { McpToolCallsService } from './mcp-tool-calls.service';

/** Management of the MCP gateway: servers, what each key may use, and the log. */
@Controller('api/v1')
export class McpServersController {
  constructor(
    private readonly servers: McpServersService,
    private readonly access: McpAccessService,
    private readonly calls: McpToolCallsService,
    private readonly agents: ResolveAgentService,
  ) {}

  @Get('mcp-servers')
  async list(@TenantCtx() ctx: TenantContext) {
    return { servers: await this.servers.list(ctx.tenantId) };
  }

  @Post('mcp-servers')
  create(@TenantCtx() ctx: TenantContext, @Body() body: CreateMcpServerDto) {
    return this.servers.create(ctx.tenantId, body);
  }

  @Get('mcp-servers/:id')
  get(@TenantCtx() ctx: TenantContext, @Param('id') id: string) {
    return this.servers.get(ctx.tenantId, id);
  }

  @Patch('mcp-servers/:id')
  update(
    @TenantCtx() ctx: TenantContext,
    @Param('id') id: string,
    @Body() body: UpdateMcpServerDto,
  ) {
    return this.servers.update(ctx.tenantId, id, body);
  }

  @Delete('mcp-servers/:id')
  async remove(@TenantCtx() ctx: TenantContext, @Param('id') id: string) {
    await this.servers.remove(ctx.tenantId, id);
    return { deleted: true };
  }

  /** Reads the tools again, and so tests the connection: see `last_error` in the answer. */
  @Post('mcp-servers/:id/refresh-tools')
  refresh(@TenantCtx() ctx: TenantContext, @Param('id') id: string) {
    return this.servers.refresh(ctx.tenantId, id);
  }

  @Get('agents/:agentName/mcp-servers')
  async listForAgent(@TenantCtx() ctx: TenantContext, @Param('agentName') agentName: string) {
    const agent = await this.agents.resolve(ctx.tenantId, agentName);
    return { servers: await this.access.listForAgent(agent.tenant_id, agent.id) };
  }

  @Put('agents/:agentName/mcp-servers/:id')
  async setAccess(
    @TenantCtx() ctx: TenantContext,
    @Param('agentName') agentName: string,
    @Param('id') id: string,
    @Body() body: SetMcpAccessDto,
  ) {
    const agent = await this.agents.resolve(ctx.tenantId, agentName);
    return this.access.set(agent.tenant_id, agent.id, id, body);
  }

  @Get('mcp-tool-calls')
  @UseInterceptors(DashboardReadInterceptor)
  listCalls(@TenantCtx() ctx: TenantContext, @Query() query: McpToolCallsQueryDto) {
    return this.calls.list(ctx.tenantId, query);
  }
}
