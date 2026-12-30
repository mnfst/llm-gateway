import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import type { Repository } from 'typeorm';
import type { TenantProvider } from '../../../entities/tenant-provider.entity';
import { ProviderModelRegistryService } from '../../../model-discovery/provider-model-registry.service';
import type { ProviderParamSpecService } from '../../routing-core/provider-param-spec.service';
import { ProviderClient } from '../provider-client';
import { PROVIDER_ENDPOINTS, type ProviderEndpoint } from '../provider-endpoints';
import { ReasoningEffortSupport } from '../reasoning-effort-support';

/** What the parameter catalog says about each model. */
const CATALOG: Record<string, Record<string, unknown[]>> = {
  'groq/openai/gpt-oss-120b': { temperature: [], reasoning_effort: ['low', 'medium', 'high'] },
  'groq/llama-3.3-70b-versatile': { temperature: [] },
  'zai/glm-5.4': { reasoning_effort: ['low', 'high', 'max'] },
  'moonshot/kimi-k3': { reasoning_effort: ['low', 'high', 'max'] },
  'mistral/mistral-small': { reasoning_effort: ['none', 'high'] },
  'mistral/magistral-small': { reasoning_effort: ['high'] },
  'nous/some-model': { reasoning_effort: ['high'] },
};

/**
 * Many clients send `reasoning_effort` to every model. It must reach the models
 * that take it, and only with a level they take: others refuse the request.
 */
describe('reasoning_effort per model (HTTP boundary)', () => {
  let server: Server;
  let received: Record<string, unknown>[];
  const registry = new ProviderModelRegistryService({} as Repository<TenantProvider>);
  const specs = {
    getSpecs: async (provider: string, _authType: string, model: string) =>
      Object.entries(CATALOG[`${provider}/${model}`] ?? {}).map(([path, values]) => ({
        path,
        values,
      })),
  };
  const client = new ProviderClient(
    undefined,
    undefined,
    undefined,
    undefined,
    new ReasoningEffortSupport(specs as unknown as ProviderParamSpecService, registry),
  );
  const previousMode = process.env.MANIFEST_MODE;
  const endpoints = ['groq', 'mistral', 'zai', 'moonshot', 'nous'];
  const originals = new Map(endpoints.map((key) => [key, PROVIDER_ENDPOINTS[key]]));

  beforeAll(async () => {
    process.env.MANIFEST_MODE = 'selfhosted';
    server = createServer(async (req, res) => {
      const chunks: Buffer[] = [];
      for await (const chunk of req) chunks.push(Buffer.from(chunk));
      received.push(JSON.parse(Buffer.concat(chunks).toString()));
      res.setHeader('Content-Type', 'application/json');
      res.end(
        JSON.stringify({
          id: 'chat-test',
          object: 'chat.completion',
          model: 'm',
          choices: [
            { index: 0, message: { role: 'assistant', content: 'ok' }, finish_reason: 'stop' },
          ],
          usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 },
        }),
      );
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    for (const key of endpoints) PROVIDER_ENDPOINTS[key] = { ...originals.get(key)!, baseUrl };
  });
  beforeAll(() =>
    registry.registerModels('mistral', [
      { id: 'mistral-large-4', reasoningEfforts: ['low', 'medium', 'high'] },
      { id: 'magistral-small', reasoningEfforts: [] },
      { id: 'mistral-tiny' },
    ]),
  );
  beforeEach(() => {
    received = [];
  });
  afterAll(async () => {
    for (const key of endpoints) PROVIDER_ENDPOINTS[key] = originals.get(key)!;
    await new Promise<void>((resolve, reject) =>
      server.close((err) => (err ? reject(err) : resolve())),
    );
    if (previousMode === undefined) delete process.env.MANIFEST_MODE;
    else process.env.MANIFEST_MODE = previousMode;
  });

  const sent = async (
    provider: string,
    model: string,
    body: Record<string, unknown>,
    options: { customEndpoint?: ProviderEndpoint; messages?: boolean } = {},
  ) => {
    const messages = [{ role: 'user', content: 'hello' }];
    await client.forward({
      provider,
      model,
      apiKey: 'test-not-a-secret',
      authType: 'api_key',
      body: { messages, ...body },
      stream: false,
      customEndpoint: options.customEndpoint,
      ...(options.messages
        ? { apiMode: 'messages' as const, resolveChatBody: async () => ({ messages }) }
        : {}),
    });
    return received[0].reasoning_effort;
  };

  it.each([
    ['groq', 'openai/gpt-oss-120b', 'low'],
    ['zai', 'glm-5.4', 'max'],
    ['moonshot', 'kimi-k3', 'high'],
    // Mistral's own model list, then the catalog for a model it says nothing about.
    ['mistral', 'mistral-large-4', 'medium'],
    ['mistral', 'mistral-small', 'none'],
  ])('sends %s %s the effort %s', async (provider, model, effort) => {
    expect(await sent(provider, model, { reasoning_effort: effort })).toBe(effort);
  });

  it.each([
    ['a level the model refuses', 'zai', 'glm-5.4', 'medium'],
    ['a level the model refuses', 'mistral', 'mistral-large-4', 'max'],
    ['a model without the setting', 'groq', 'llama-3.3-70b-versatile', 'low'],
    ['a model nothing is known about', 'mistral', 'mistral-tiny', 'high'],
    ['a model whose provider says it takes none', 'mistral', 'magistral-small', 'high'],
    ['a provider that does not document the field', 'nous', 'some-model', 'high'],
  ])('keeps dropping it for %s (%s %s %s)', async (_why, provider, model, effort) => {
    expect(await sent(provider, model, { reasoning_effort: effort })).toBeUndefined();
  });

  it('knows a provider reached through a stored region', async () => {
    const customEndpoint = { ...PROVIDER_ENDPOINTS.zai };
    const body = { reasoning_effort: 'low' };
    expect(await sent('zai', 'glm-5.4', body, { customEndpoint })).toBe('low');
  });

  it('follows the same rule for the effort of a Messages request', async () => {
    const ask = (effort: string) =>
      sent('zai', 'glm-5.4', { output_config: { effort } }, { messages: true });
    expect(await ask('high')).toBe('high');
    received = [];
    expect(await ask('medium')).toBeUndefined();
  });
});
