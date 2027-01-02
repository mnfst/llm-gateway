import { ProtocolError, SdkError, SdkErrorCode, SdkHttpError } from '@modelcontextprotocol/client';
import {
  McpUpstreamError,
  describeUpstreamFailure,
  isServerHttpError,
  timeoutError,
} from './upstream-error';

const ctx = { serverName: 'Demo', headers: { 'X-Key': 'topsecret' }, timeoutMs: 1000 };
const say = (error: unknown) => describeUpstreamFailure(error, ctx).message;
const http = (status: number, text?: unknown) =>
  new SdkHttpError(SdkErrorCode.ClientHttpNotImplemented, `status ${status}`, { status, text });

describe('describeUpstreamFailure', () => {
  it('keeps its own errors', () => {
    const own = new McpUpstreamError('mine');
    expect(describeUpstreamFailure(own, ctx)).toBe(own);
  });

  it('quotes what the server wrote, without the credentials', () => {
    expect(say(http(422, 'key topsecret is bad'))).toBe(
      'The MCP server "Demo" answered with HTTP 422: key [REDACTED] is bad',
    );
    expect(say(http(404))).toBe('The MCP server "Demo" answered with HTTP 404.');
    expect(say(http(302, 'body'))).toContain('status 302');
  });

  it('explains each kind of failure', () => {
    expect(say(http(403))).toContain('refused the credentials');
    expect(say(new ProtocolError(-32000, 'nope'))).toContain('refused the request: ');
    expect(say(new SdkError(SdkErrorCode.RequestTimeout, 'slow'))).toBe(timeoutError(ctx).message);
    expect(say('odd')).toContain('did not answer as an MCP server should: odd');
  });

  it('finds the network error under the wrappers', () => {
    const refused = Object.assign(new Error('x'), { code: 'ECONNREFUSED' });
    const fetchFailed = new TypeError('fetch failed', { cause: refused });
    expect(say(fetchFailed)).toBe('Manifest could not reach the MCP server "Demo" (ECONNREFUSED).');
    const both = new TypeError('fetch failed', { cause: new AggregateError([refused]) });
    expect(say(both)).toContain('(ECONNREFUSED)');
    expect(say(Object.assign(new Error('x'), { code: 'EAI_AGAIN' }))).toContain('(EAI_AGAIN)');
    // A code of the SDK is no network error.
    const sdk = Object.assign(new Error('x'), { code: 'ERA_NEGOTIATION_FAILED' });
    expect(say(sdk)).not.toContain('could not reach');
  });

  it('only treats a 5xx as a server failure', () => {
    expect([http(500), http(404), new Error('x')].map(isServerHttpError)).toEqual([
      true,
      false,
      false,
    ]);
  });
});
