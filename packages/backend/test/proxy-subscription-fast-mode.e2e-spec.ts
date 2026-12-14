import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { DataSource } from 'typeorm';
import { encrypt, getEncryptionSecret } from '../src/common/utils/crypto.util';
import { HeaderTier } from '../src/entities/header-tier.entity';
import { TenantProvider } from '../src/entities/tenant-provider.entity';
import { RoutingCacheService } from '../src/routing/routing-core/routing-cache.service';
import { createTestApp, TEST_AGENT_ID, TEST_OTLP_KEY, TEST_TENANT_ID } from './helpers';

const MODEL = 'gpt-6.2-sol';
const CODEX_RESPONSES_URL = 'https://chatgpt.com/backend-api/codex/responses';
const ACCOUNTS = [
  { id: 'fast-primary', label: 'Primary', token: 'primary-subscription-token' },
  { id: 'fast-fallback', label: 'Fallback', token: 'fallback-subscription-token' },
];

describe('OpenAI subscription Fast mode fallback', () => {
  let app: INestApplication;

  beforeAll(async () => {
    app = await createTestApp();
    const ds = app.get(DataSource);
    const route = { provider: 'openai', authType: 'subscription' as const, model: MODEL };
    const secret = getEncryptionSecret();
    await ds.getRepository(TenantProvider).insert(
      ACCOUNTS.map(({ id, label, token }) => ({
        id,
        label,
        tenant_id: TEST_TENANT_ID,
        agent_id: TEST_AGENT_ID,
        provider: route.provider,
        auth_type: route.authType,
        api_key_encrypted: encrypt(token, secret),
        cached_models: [
          {
            id: MODEL,
            displayName: MODEL,
            provider: route.provider,
            authType: route.authType,
            contextWindow: 128000,
            inputPricePerToken: 0,
            outputPricePerToken: 0,
            qualityScore: 5,
          },
        ],
      })),
    );
    await ds.query(
      'INSERT INTO agent_enabled_providers (agent_id, tenant_provider_id) VALUES ($1, $2), ($1, $3)',
      [TEST_AGENT_ID, ACCOUNTS[0].id, ACCOUNTS[1].id],
    );
    await ds.getRepository(HeaderTier).insert({
      id: 'fast-mode-tier',
      tenant_id: TEST_TENANT_ID,
      agent_id: TEST_AGENT_ID,
      name: 'Sol',
      header_key: 'x-manifest-tier',
      header_value: 'sol',
      badge_color: 'indigo',
      override_route: { ...route, keyLabel: ACCOUNTS[0].label },
      fallback_routes: [{ ...route, keyLabel: ACCOUNTS[1].label }],
    });
    app.get(RoutingCacheService).invalidateAgent(TEST_AGENT_ID);
  }, 30000);

  afterAll(async () => {
    jest.restoreAllMocks();
    await app?.close();
  });

  it('sends priority to both accounts when the primary is rate limited', async () => {
    const attempts: Array<{ authorization: string | null; serviceTier: unknown }> = [];
    const originalFetch = global.fetch;
    jest.spyOn(global, 'fetch').mockImplementation(async (input, init) => {
      if (input !== CODEX_RESPONSES_URL) return originalFetch(input, init);

      const authorization = new Headers(init?.headers).get('authorization');
      const body = JSON.parse(String(init?.body));
      attempts.push({ authorization, serviceTier: body.service_tier });

      if (authorization === `Bearer ${ACCOUNTS[0].token}`) {
        return Response.json({ error: { message: 'Rate limited' } }, { status: 429 });
      }
      const completed = {
        type: 'response.completed',
        response: {
          id: 'resp-fast',
          model: MODEL,
          output: [
            {
              type: 'message',
              role: 'assistant',
              content: [{ type: 'output_text', text: 'pong' }],
            },
          ],
        },
      };
      return new Response(`event: response.completed\ndata: ${JSON.stringify(completed)}\n\n`, {
        headers: { 'content-type': 'text/event-stream' },
      });
    });

    const res = await request(app.getHttpServer())
      .post('/v1/chat/completions')
      .set('Authorization', `Bearer ${TEST_OTLP_KEY}`)
      .set('x-manifest-tier', 'sol')
      .send({
        model: 'sol',
        messages: [{ role: 'user', content: 'ping' }],
        service_tier: 'priority',
      })
      .expect(200);

    expect(res.headers['x-manifest-fallback-from']).toBe(MODEL);
    expect(res.body.choices[0].message.content).toBe('pong');
    expect(attempts).toEqual(
      ACCOUNTS.map(({ token }) => ({ authorization: `Bearer ${token}`, serviceTier: 'priority' })),
    );
  });
});
