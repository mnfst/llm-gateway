/**
 * A script that sets up a new account sends its requests at the same time.
 * None may be refused because another one created the shared row first.
 */
import { INestApplication } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { DataSource } from 'typeorm';
import { createTestApp, TEST_API_KEY } from './helpers';

let app: INestApplication;
let ds: DataSource;

const post = (path: string, userId: string, body: object) =>
  request(app.getHttpServer())
    .post(`/api/v1${path}`)
    .set('x-api-key', TEST_API_KEY)
    .set('x-test-user-id', userId)
    .send(body);

beforeAll(async () => {
  app = await createTestApp();
  ds = app.get(DataSource);
  // Made by a migration in production; the entities cannot express it.
  await ds.query(
    `CREATE UNIQUE INDEX ON tenant_providers (tenant_id, provider, auth_type, LOWER(label))`,
  );
  await app.listen(0, '127.0.0.1');
});

afterAll(async () => {
  await app.close();
});

it('creates several first keys, then connects one provider from all of them', async () => {
  const names = ['one', 'two', 'three', 'four', 'five'];
  for (let round = 0; round < 3; round++) {
    const userId = `simultaneous-${randomUUID()}`;

    const created = await Promise.all(names.map((name) => post('/agents', userId, { name })));
    expect(created.map(({ status }) => status)).toEqual(names.map(() => 201));

    const connected = await Promise.all(
      names.map((name) =>
        post(`/routing/${name}/providers`, userId, { provider: 'anthropic', apiKey: 'sk-ant-x' }),
      ),
    );
    expect(connected.map(({ status }) => status)).toEqual(names.map(() => 201));
    expect(new Set(connected.map(({ body }) => body.id)).size).toBe(1);

    const enabled = await ds.query(
      'SELECT agent_id FROM agent_enabled_providers WHERE tenant_provider_id = $1',
      [connected[0].body.id],
    );
    expect(enabled).toHaveLength(names.length);
  }
});
