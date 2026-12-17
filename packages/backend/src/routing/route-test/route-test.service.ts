import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PLATFORM_API_SURFACES } from 'manifest-shared';
import { ApiKeyGeneratorService } from '../../otlp/services/api-key.service';
import { listenerOrigin } from './listener-origin';

const ROUTE_TEST_TIMEOUT_MS = 120_000;

/**
 * The route test's own "no": the request was refused, failed, timed out or
 * could not reach the gateway, and the message is the text the caller reads.
 * Anything else run() throws (a database fault) is a server error, not an answer.
 */
export class RouteTestRefusal extends Error {}

interface SurfaceResult {
  reply: string;
  servedModel: string | null;
  tokens?: number;
}

/** The key a route test sends through: its name and its tool, if any. */
export interface RouteTestKey {
  agent_name: string;
  agent_platform: string | null;
}

export interface RouteTestOptions {
  prompt?: string;
  tier?: string;
  model?: string;
  /** Force a platform surface (e.g. claude-code) instead of the key's platform. */
  platform?: string;
}

export interface RouteTestResult {
  agent: string;
  ok: true;
  surface: string;
  platform?: string;
  requested_model: string;
  tier?: string;
  served_model: string | null;
  duration_ms: number;
  tokens?: number;
  reply: string;
}

function parseCompletionSurface(parsed: Record<string, unknown>): SurfaceResult {
  const choice = (parsed['choices'] as Array<Record<string, unknown>> | undefined)?.[0];
  const message = choice?.['message'] as { content?: string } | undefined;
  const usage = parsed['usage'] as
    { prompt_tokens?: number; completion_tokens?: number } | undefined;
  return {
    reply: message?.content ?? '',
    servedModel: typeof parsed['model'] === 'string' ? parsed['model'] : null,
    ...(usage?.prompt_tokens !== undefined
      ? { tokens: (usage.prompt_tokens ?? 0) + (usage.completion_tokens ?? 0) }
      : {}),
  };
}

function parseMessagesSurface(parsed: Record<string, unknown>): SurfaceResult {
  const blocks = parsed['content'] as Array<Record<string, unknown>> | undefined;
  const textBlock = blocks?.find((b) => b['type'] === 'text');
  const usage = parsed['usage'] as { input_tokens?: number; output_tokens?: number } | undefined;
  return {
    reply: typeof textBlock?.['text'] === 'string' ? (textBlock['text'] as string) : '',
    servedModel: typeof parsed['model'] === 'string' ? parsed['model'] : null,
    ...(usage?.input_tokens !== undefined
      ? { tokens: (usage.input_tokens ?? 0) + (usage.output_tokens ?? 0) }
      : {}),
  };
}

function parseResponsesSurface(parsed: Record<string, unknown>): SurfaceResult {
  const output = parsed['output'] as Array<Record<string, unknown>> | undefined;
  let reply = '';
  for (const item of output ?? []) {
    if (item['type'] !== 'message') continue;
    const content = item['content'] as Array<Record<string, unknown>> | undefined;
    for (const part of content ?? []) {
      if (part['type'] === 'output_text' && typeof part['text'] === 'string') reply += part['text'];
    }
  }
  const usage = parsed['usage'] as { input_tokens?: number; output_tokens?: number } | undefined;
  return {
    reply,
    servedModel: typeof parsed['model'] === 'string' ? parsed['model'] : null,
    ...(usage?.input_tokens !== undefined
      ? { tokens: (usage.input_tokens ?? 0) + (usage.output_tokens ?? 0) }
      : {}),
  };
}

function hasSurfacePayload(surface: string, parsed: Record<string, unknown>): boolean {
  const nonEmpty = (value: unknown): boolean => Array.isArray(value) && value.length > 0;
  if (surface === 'messages') return nonEmpty(parsed['content']);
  if (surface === 'responses') return nonEmpty(parsed['output']);
  return nonEmpty(parsed['choices']);
}

/**
 * Sends one real request through a key's route, on the proxy surface its tool
 * speaks, and reads the answer. The service behind manifest_routing_test and
 * POST /api/v1/agents/:agentName/test-request. A refused, failed or timed-out
 * request throws a RouteTestRefusal whose message is the text the caller
 * would read; the request is recorded under the key like any other.
 */
@Injectable()
export class RouteTestService {
  constructor(
    private readonly apiKeys: ApiKeyGeneratorService,
    private readonly config: ConfigService,
  ) {}

  /**
   * `origin` defaults to this process's own listener, not the public URL: the
   * request still carries the key's real secret and goes through the guard.
   */
  async run(
    tenantId: string,
    key: RouteTestKey,
    options: RouteTestOptions,
    origin: string = this.ownOrigin(),
  ): Promise<RouteTestResult> {
    const { prompt, tier, model, platform: platformOverride } = options;
    if (
      platformOverride !== undefined &&
      !Object.prototype.hasOwnProperty.call(PLATFORM_API_SURFACES, platformOverride)
    ) {
      throw new RouteTestRefusal(`Unknown platform: ${platformOverride}`);
    }
    const platform = platformOverride ?? key.agent_platform ?? undefined;
    const surface =
      (platform ? (PLATFORM_API_SURFACES as Record<string, string>)[platform] : undefined) ??
      'chat_completions';
    const secret = await this.apiKeys.getKeyForAgent(tenantId, key.agent_name);
    if (!secret.fullKey) throw new RouteTestRefusal('No active key for this agent');

    const endpoint =
      surface === 'messages'
        ? `${origin}/v1/messages`
        : surface === 'responses'
          ? `${origin}/v1/responses`
          : `${origin}/v1/chat/completions`;
    const text = prompt ?? 'Reply with exactly: OK';
    const requestedModel = model ?? 'auto';
    const body =
      surface === 'messages'
        ? { model: requestedModel, max_tokens: 64, messages: [{ role: 'user', content: text }] }
        : surface === 'responses'
          ? { model: requestedModel, input: text }
          : { model: requestedModel, messages: [{ role: 'user', content: text }] };

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), ROUTE_TEST_TIMEOUT_MS);
    const started = Date.now();
    let response: Response;
    let raw: string;
    try {
      response = await fetch(endpoint, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${secret.fullKey}`,
          'Content-Type': 'application/json',
          ...(surface === 'messages' ? { 'anthropic-version': '2023-06-01' } : {}),
          ...(tier ? { 'x-manifest-tier': tier } : {}),
        },
        body: JSON.stringify(body),
        signal: controller.signal,
      });
      raw = await response.text();
    } catch {
      // The request never got an answer: an outcome of the test, said in plain
      // words, without the network error's own detail.
      throw new RouteTestRefusal(
        controller.signal.aborted
          ? `The test request got no answer within ${ROUTE_TEST_TIMEOUT_MS / 1000} seconds`
          : `The test request could not reach the gateway at ${endpoint}`,
      );
    } finally {
      clearTimeout(timer);
    }
    const durationMs = Date.now() - started;

    let parsed: Record<string, unknown> = {};
    let parsedOk = false;
    try {
      const value: unknown = JSON.parse(raw);
      if (typeof value === 'object' && value !== null) {
        parsed = value as Record<string, unknown>;
        parsedOk = true;
      }
    } catch {
      /* non-JSON body → handled below */
    }
    if (!response.ok) {
      const message = (parsed['error'] as { message?: string } | undefined)?.message;
      throw new RouteTestRefusal(message ?? `Route test failed with HTTP ${response.status}`);
    }
    if (!parsedOk || !hasSurfacePayload(surface, parsed)) {
      throw new RouteTestRefusal(
        `Route test got HTTP ${response.status} but no ${surface} payload`,
      );
    }
    const surfaceResult =
      surface === 'messages'
        ? parseMessagesSurface(parsed)
        : surface === 'responses'
          ? parseResponsesSurface(parsed)
          : parseCompletionSurface(parsed);
    if (/^\[🦚 Manifest M\d+\]/.test(surfaceResult.reply)) {
      throw new RouteTestRefusal(surfaceResult.reply);
    }
    return {
      agent: key.agent_name,
      ok: true,
      surface,
      ...(platform ? { platform } : {}),
      requested_model: requestedModel,
      ...(tier ? { tier } : {}),
      served_model: surfaceResult.servedModel,
      duration_ms: durationMs,
      ...(surfaceResult.tokens !== undefined ? { tokens: surfaceResult.tokens } : {}),
      reply: surfaceResult.reply,
    };
  }

  private ownOrigin(): string {
    const bindAddress = this.config.get<string>('app.bindAddress');
    const origin = listenerOrigin(this.config.get<number>('app.port', 3001), bindAddress);
    if (!origin) {
      throw new RouteTestRefusal(
        `The test request cannot reach a gateway bound to the scoped address ${bindAddress}. Bind it to an address without a zone (%) to use it.`,
      );
    }
    return origin;
  }
}
