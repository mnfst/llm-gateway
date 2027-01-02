import { CliIo, clientFromFlags, printJson } from '../context';
import { resolveAgentKey } from './agent';
import { PLATFORM_CATALOG, PlatformCatalogEntry } from '../provider-catalog.gen';
import { slugifyAgentName } from '../slug';
import { unreachableHint } from '../config';
import { CliError } from '../errors';
import { parseArgs, requirePositional } from '../args';
import { CLI_USER_AGENT } from '../version';

const TEST_TIMEOUT_MS = 120_000;

/**
 * Which proxy surface a platform's real traffic uses — read from the
 * generated catalog (source of truth: manifest-shared PLATFORM_API_SURFACES),
 * so a platform added in Manifest gets the right test surface automatically.
 */
const SURFACE_BY_PLATFORM = new Map(PLATFORM_CATALOG.map((p) => [p.id, p.surface]));

interface SurfaceResult {
  reply: string;
  servedModel: string | null;
  tokens?: number;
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

/** OpenAI Responses API: reply lives in `output[].content[].output_text`. */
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

type Surface = PlatformCatalogEntry['surface'];

interface SurfaceSpec {
  /** Proxy path the test request is sent to. */
  path: string;
  /** Field the surface's 2xx body must carry as a non-empty array. */
  payloadKey: string;
  body: (model: string, prompt: string) => { model: string } & Record<string, unknown>;
  parse: (parsed: Record<string, unknown>) => SurfaceResult;
}

// "auto" means "route me" on every public surface, /v1/messages included — a
// concrete model is what the proxy reads as an explicit route override.
// --model is that override when the caller wants it.
const SURFACES: Record<Surface, SurfaceSpec> = {
  messages: {
    path: '/v1/messages',
    payloadKey: 'content',
    body: (model, prompt) => ({
      model,
      max_tokens: 64,
      messages: [{ role: 'user', content: prompt }],
    }),
    parse: parseMessagesSurface,
  },
  responses: {
    path: '/v1/responses',
    payloadKey: 'output',
    body: (model, prompt) => ({ model, input: prompt }),
    parse: parseResponsesSurface,
  },
  chat_completions: {
    path: '/v1/chat/completions',
    payloadKey: 'choices',
    body: (model, prompt) => ({ model, messages: [{ role: 'user', content: prompt }] }),
    parse: parseCompletionSurface,
  },
};

/**
 * Whether the parsed body carries the fields the selected surface must return.
 * A 2xx with `{}` or `[]` must not read as a verified route.
 */
function hasSurfacePayload(spec: SurfaceSpec, parsed: Record<string, unknown>): boolean {
  const value = parsed[spec.payloadKey];
  return Array.isArray(value) && value.length > 0;
}

/**
 * POST the test request to the agent's route. The body is consumed inside the
 * abort scope so a stalled response cannot hang the verifier after the timer
 * was cleared.
 */
async function postRouteTest(
  io: CliIo,
  resolved: { origin: string; key: string },
  surface: Surface,
  request: { path: string; body: object; tier: string | undefined },
): Promise<{ response: Response; text: string; durationMs: number }> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TEST_TIMEOUT_MS);
  const started = Date.now();
  let response: Response;
  let text: string;
  try {
    response = await io.fetchImpl(`${resolved.origin}${request.path}`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${resolved.key}`,
        'Content-Type': 'application/json',
        // Node's fetch sends `User-Agent: node` by default, which makes a CLI
        // test request indistinguishable from any other Node caller in the
        // gateway's caller_attribution. Same value ApiClient sends.
        'User-Agent': CLI_USER_AGENT,
        ...(surface === 'messages' ? { 'anthropic-version': '2023-06-01' } : {}),
        ...(request.tier ? { 'x-manifest-tier': request.tier } : {}),
      },
      body: JSON.stringify(request.body),
      signal: controller.signal,
    });
    text = await response.text();
  } catch (error) {
    throw new CliError(
      'network_error',
      `Could not reach ${resolved.origin}: ${error instanceof Error ? error.message : String(error)}`,
      unreachableHint(resolved.origin),
    );
  } finally {
    clearTimeout(timer);
  }
  return { response, text, durationMs: Date.now() - started };
}

/**
 * Turn the proxy's answer into a verified result. Manifest errors that the
 * proxy wraps as HTTP-200 assistant text are unmasked into real failures.
 */
function readSurfaceResult(
  response: Response,
  text: string,
  surface: Surface,
  agent: string,
): SurfaceResult {
  let parsed: Record<string, unknown> = {};
  let parsedOk = false;
  try {
    const raw: unknown = JSON.parse(text);
    if (typeof raw === 'object' && raw !== null) {
      parsed = raw as Record<string, unknown>;
      parsedOk = true;
    }
  } catch {
    /* non-JSON body → handled below */
  }
  if (!response.ok) {
    const err = (parsed['error'] as { message?: string } | undefined)?.message;
    throw new CliError(
      'route_test_failed',
      err ?? `Route test failed with HTTP ${response.status}`,
      'See mnfst routing status ' + agent,
      response.status,
    );
  }
  // A 2xx without the surface's payload is not a verified route; without this
  // the surface parser returns an empty reply and the test falsely passes.
  const spec = SURFACES[surface];
  if (!parsedOk || !hasSurfacePayload(spec, parsed)) {
    throw new CliError(
      'route_test_failed',
      `Route test got HTTP ${response.status} but no ${surface} payload`,
      'See mnfst routing status ' + agent,
      response.status,
    );
  }
  const result = spec.parse(parsed);
  if (/^\[🦚 Manifest M\d+\]/.test(result.reply)) {
    throw new CliError('route_test_failed', result.reply, 'See mnfst routing status ' + agent);
  }
  return result;
}

/**
 * Send ONE real request through the agent's route to prove the config works
 * end-to-end — the closing move after `agent configure`. Not an inference
 * client: fixed shape, canned default prompt, facts-first output. Manifest
 * errors that the proxy wraps as HTTP-200 assistant text are unmasked into
 * real failures so a broken route can never look like an answer.
 */
export async function routingTest(io: CliIo, argv: string[]): Promise<number | void> {
  const args = parseArgs(argv, { strings: ['url', 'tier', 'model', 'as'] });
  const agent = slugifyAgentName(requirePositional(args, 0, '<agent-name>'));
  const prompt = args.positionals.slice(1).join(' ').trim() || 'Reply with exactly: OK';

  // Surface selection: --as override, else the agent's own stored platform.
  // An unknown --as would silently fall back to chat_completions and test the
  // wrong surface, so it fails loudly — before any network call, like agent
  // create's --platform.
  let platform: string | undefined = args.strings['as'];
  if (platform !== undefined && !SURFACE_BY_PLATFORM.has(platform)) {
    throw new CliError(
      'invalid_platform',
      `Unknown platform: ${platform}. Valid platforms: ${[...SURFACE_BY_PLATFORM.keys()].join(', ')}`,
      'Run mnfst agent platforms to list them',
    );
  }

  const resolved = await resolveAgentKey(io, args, agent);
  if (!platform) {
    const { client } = clientFromFlags(io, args);
    const info = (await client.request('GET', `/agents/${encodeURIComponent(agent)}`)) as {
      agent: { agent_platform?: string | null } | null;
    };
    platform = info.agent?.agent_platform ?? undefined;
  }
  const surface = SURFACE_BY_PLATFORM.get(platform ?? '') ?? 'chat_completions';

  const spec = SURFACES[surface];
  const requestBody = spec.body(args.strings['model'] ?? 'auto', prompt);
  const { response, text, durationMs } = await postRouteTest(io, resolved, surface, {
    path: spec.path,
    body: requestBody,
    tier: args.strings['tier'],
  });
  const result = readSurfaceResult(response, text, surface, agent);

  printJson(io, {
    agent,
    ok: true,
    surface,
    ...(platform ? { platform } : {}),
    requested_model: requestBody.model,
    ...(args.strings['tier'] ? { tier: args.strings['tier'] } : {}),
    served_model: result.servedModel,
    duration_ms: durationMs,
    ...(result.tokens !== undefined ? { tokens: result.tokens } : {}),
    reply: result.reply,
  });
}
