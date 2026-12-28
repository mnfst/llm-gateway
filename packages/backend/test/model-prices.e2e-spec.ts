import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { createTestApp, TEST_API_KEY } from './helpers';

let app: INestApplication;

beforeAll(async () => {
  app = await createTestApp();
}, 30000);

afterAll(async () => {
  await app.close();
});

const api = () => request(app.getHttpServer());
const auth = (r: request.Test) => r.set('x-api-key', TEST_API_KEY);

describe('GET /api/v1/model-prices', () => {
  it('should include per-million pricing fields', async () => {
    const res = await auth(api().get('/api/v1/model-prices')).expect(200);

    const gpt4o = res.body.models.find(
      (m: { model_name: string }) => m.model_name === 'openai/gpt-4o',
    );
    expect(gpt4o).toBeDefined();
    expect(gpt4o.provider).toBe('OpenAI');
    expect(gpt4o.input_price_per_million).toBeCloseTo(2.5, 1);
    expect(gpt4o.output_price_per_million).toBeCloseTo(10, 1);
    expect(res.body).toHaveProperty('lastSyncedAt');
  });

  it('should include models from OpenRouter and manual providers', async () => {
    const res = await auth(api().get('/api/v1/model-prices')).expect(200);

    const providers = new Set(
      res.body.models.map((m: { provider: string }) => m.provider),
    );
    // Supported providers extracted from OpenRouter data
    expect(providers.has('OpenAI')).toBe(true);
    expect(providers.has('Anthropic')).toBe(true);
    // Manual pricing entries keep their real provider
    expect(providers.has('Z.ai')).toBe(true);
  });

  it('should reject request without auth with 401', async () => {
    await api().get('/api/v1/model-prices').expect(401);
  });
});
