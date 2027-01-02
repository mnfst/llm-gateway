import { ArgumentsHost, Catch, ExceptionFilter, HttpException, HttpStatus } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Request, Response } from 'express';
import { formatManifestError } from '../common/errors/error-codes';
import { AUTH_ERROR_CODES } from '../routing/proxy/proxy-exception.filter';
import { getDashboardUrl } from '../routing/proxy/proxy-friendly-response';

/** JSON-RPC's range for errors an implementation defines. */
const SERVER_ERROR = -32000;

/**
 * Answers a refused `/v1/mcp` request as a JSON-RPC error with the real HTTP
 * status. Not `ProxyExceptionFilter`: that one records refusals in the LLM
 * ledger, where MCP traffic does not belong.
 */
@Catch(HttpException)
export class McpGatewayExceptionFilter implements ExceptionFilter {
  constructor(private readonly config: ConfigService) {}

  catch(exception: HttpException, host: ArgumentsHost): void {
    const req = host.switchToHttp().getRequest<Request>();
    const res = host.switchToHttp().getResponse<Response>();
    const status = exception.getStatus();
    if (status === HttpStatus.UNAUTHORIZED) {
      // No `resource_metadata`: this endpoint takes a key, and a client must not
      // start an OAuth flow for it.
      res.set('WWW-Authenticate', 'Bearer realm="manifest", error="invalid_token"');
    }
    res.status(status).json({
      jsonrpc: '2.0',
      error: { code: SERVER_ERROR, message: refusalMessage(exception, this.config) },
      id: requestId(req.body),
    });
  }
}

/** The sentence the caller gets, which is also the one the log keeps. */
export function refusalMessage(exception: HttpException, config: ConfigService): string {
  const status = exception.getStatus();
  const dashboardUrl = getDashboardUrl(config);
  if (status === HttpStatus.PAYMENT_REQUIRED) {
    return formatManifestError('M204', { upgradeUrl: `${dashboardUrl}/upgrade?reason=requests` });
  }
  const authCode = AUTH_ERROR_CODES[exception.message];
  if (authCode) return `${formatManifestError(authCode)} Dashboard: ${dashboardUrl}`;
  return exception.message;
}

function requestId(body: unknown): string | number | null {
  const id = (body as { id?: unknown } | undefined)?.id;
  return typeof id === 'string' || typeof id === 'number' ? id : null;
}
