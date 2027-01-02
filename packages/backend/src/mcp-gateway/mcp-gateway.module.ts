import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { BillingModule } from '../billing/billing.module';
import { CommonModule } from '../common/common.module';
import { AgentMcpServerAccess } from '../entities/agent-mcp-server.entity';
import { McpServerConnection } from '../entities/mcp-server.entity';
import { McpToolCall } from '../entities/mcp-tool-call.entity';
import { OtlpModule } from '../otlp/otlp.module';
import { ProxyModule } from '../routing/proxy/proxy.module';
import { RoutingCoreModule } from '../routing/routing-core/routing-core.module';
import { McpAccessService } from './mcp-access.service';
import { McpGatewayController } from './mcp-gateway.controller';
import { McpGatewayService } from './mcp-gateway.service';
import { McpServersController } from './mcp-servers.controller';
import { McpServersService } from './mcp-servers.service';
import { McpToolCallsService } from './mcp-tool-calls.service';
import { McpUpstreamService } from './mcp-upstream.service';

/**
 * The MCP gateway: one MCP endpoint per key (`POST /v1/mcp`) for the tools of
 * the MCP servers its owner connected. `McpModule` is something else: the
 * server through which an AI client manages Manifest.
 */
@Module({
  imports: [
    TypeOrmModule.forFeature([McpServerConnection, AgentMcpServerAccess, McpToolCall]),
    CommonModule,
    OtlpModule,
    BillingModule,
    RoutingCoreModule,
    // For the rate and concurrency limits `/v1` requests share.
    ProxyModule,
  ],
  controllers: [McpGatewayController, McpServersController],
  providers: [
    McpGatewayService,
    McpServersService,
    McpAccessService,
    McpToolCallsService,
    McpUpstreamService,
  ],
  exports: [McpServersService, McpAccessService, McpToolCallsService],
})
export class McpGatewayModule {}
