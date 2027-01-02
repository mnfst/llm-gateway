import {
  BadRequestException,
  Controller,
  Delete,
  Get,
  HttpException,
  Post,
  Req,
  Res,
  UseFilters,
  UseGuards,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { SkipThrottle } from '@nestjs/throttler';
import { createMcpHandler } from '@modelcontextprotocol/server';
import type { IncomingHttpHeaders } from 'node:http';
import type { Request, Response } from 'express';
import { PlanService } from '../billing/plan.service';
import { Public } from '../common/decorators/public.decorator';
import { trackPendingWork } from '../common/utils/pending-work';
import { AgentKeyAuthGuard } from '../otlp/guards/agent-key-auth.guard';
import type { IngestionContext } from '../otlp/interfaces/ingestion-context.interface';
import { ProxyRateLimiter } from '../routing/proxy/proxy-rate-limiter';
import { buildGatewayServer } from './gateway-server';
import { McpGatewayExceptionFilter, refusalMessage } from './mcp-gateway-exception.filter';
import { McpGatewayService } from './mcp-gateway.service';

type GatewayRequest = Request & { ingestionContext: IngestionContext };

/**
 * The MCP endpoint of a key: the tools of the servers its owner turned on for
 * it. Same credential and same admission as the rest of `/v1`. Not to be
 * confused with `/api/v1/mcp`, the server that manages Manifest itself.
 *
 * Stateless: one server per POST. There is no session and no stream to open,
 * hence the 405 on GET and DELETE.
 */
@Controller('v1/mcp')
@Public()
@SkipThrottle()
@UseFilters(McpGatewayExceptionFilter)
export class McpGatewayController {
  constructor(
    private readonly gateway: McpGatewayService,
    private readonly rateLimiter: ProxyRateLimiter,
    private readonly planService: PlanService,
    private readonly config: ConfigService,
  ) {}

  @Get()
  rejectGet(@Res() res: Response): void {
    rejectMethod(res);
  }

  @Delete()
  rejectDelete(@Res() res: Response): void {
    rejectMethod(res);
  }

  @Post()
  @UseGuards(AgentKeyAuthGuard)
  async handle(@Req() req: GatewayRequest, @Res() res: Response): Promise<void> {
    await trackPendingWork(this.serve(req, res));
  }

  private async serve(req: GatewayRequest, res: Response): Promise<void> {
    const caller = req.ingestionContext;
    await this.admit(req);
    try {
      const callerLeft = new AbortController();
      res.once('close', () => callerLeft.abort());
      if (res.closed) callerLeft.abort();

      const handler = createMcpHandler(
        () => buildGatewayServer(this.gateway, caller, callerLeft.signal),
        {
          responseMode: 'json',
          // A subscription would hold a concurrency slot and never carry anything.
          maxSubscriptions: 0,
          // It would warn about `responseMode` at every request.
          logger: {},
        },
      );
      const response = await handler.fetch(
        new globalThis.Request('http://localhost/v1/mcp', {
          method: 'POST',
          headers: protocolHeaders(req.headers),
        }),
        { parsedBody: req.body },
      );
      response.headers.forEach((value, name) => res.set(name, value));
      res.status(response.status).send(await response.text());
    } finally {
      this.rateLimiter.releaseSlot(caller.tenantId);
    }
  }

  /** The checks every `/v1` request passes, in the same order. Holds a slot when it returns. */
  private async admit(req: GatewayRequest): Promise<void> {
    const startedAt = Date.now();
    const { tenantId } = req.ingestionContext;
    try {
      await this.planService.assertWithinRequestLimit(req.ingestionContext);
      this.rateLimiter.checkLimit(tenantId);
      this.rateLimiter.checkIpLimit(req.ip ?? '');
      // The protocol dropped batches, and one would pass these limits as a single request.
      if (Array.isArray(req.body)) {
        throw new BadRequestException('JSON-RPC batches are not supported. Send one message.');
      }
      this.rateLimiter.acquireSlot(tenantId);
    } catch (error) {
      const tool = calledTool(req.body);
      if (tool !== null && error instanceof HttpException) {
        const reason = refusalMessage(error, this.config);
        this.gateway.recordRefusal(req.ingestionContext, tool, reason, startedAt);
      }
      throw error;
    }
  }
}

function rejectMethod(res: Response): void {
  res
    .status(405)
    .set('Allow', 'POST')
    .json({ jsonrpc: '2.0', error: { code: -32000, message: 'Method not allowed' }, id: null });
}

/** What the protocol layer reads. The key and every other inbound header stop here. */
function protocolHeaders(headers: IncomingHttpHeaders): Headers {
  const kept = new Headers();
  for (const [name, value] of Object.entries(headers)) {
    if (typeof value !== 'string') continue;
    if (name === 'accept' || name === 'content-type' || name.startsWith('mcp-')) {
      kept.set(name, value);
    }
  }
  return kept;
}

function calledTool(body: unknown): string | null {
  const message = body as { method?: unknown; params?: { name?: unknown } } | undefined;
  if (message?.method !== 'tools/call') return null;
  return typeof message.params?.name === 'string' ? message.params.name : '';
}
