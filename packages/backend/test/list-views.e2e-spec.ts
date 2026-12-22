/**
 * The saved columns of the dashboard lists, against a real database:
 * GET, PUT and DELETE /api/v1/list-views/:list. A list shows its default
 * columns (null) until a view is saved, a view is per list, and a reset drops it.
 */
import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { createTestApp, TEST_API_KEY } from './helpers';

jest.setTimeout(30_000);

let app: INestApplication;

const api = () => request(app.getHttpServer());
const get = (list: string) =>
  api().get(`/api/v1/list-views/${list}`).set('x-api-key', TEST_API_KEY);
const put = (list: string, body: unknown) =>
  api()
    .put(`/api/v1/list-views/${list}`)
    .set('x-api-key', TEST_API_KEY)
    .send(body as object);

beforeAll(async () => {
  app = await createTestApp();
});

afterAll(async () => {
  await app.close();
});

describe('list views', () => {
  it('requires a credential', async () => {
    await api().get('/api/v1/list-views/keys').expect(401);
  });

  it('answers null until a view is saved, then the saved columns, per list', async () => {
    await get('keys').expect(200, { list: 'keys', columns: null });

    const columns = [{ id: 'key' }, { id: 'tag:team', label: 'Team' }, { id: 'cost' }];
    await put('keys', {
      columns: [{ id: 'key' }, { id: 'tag:team', label: '  Team ' }, { id: 'cost', label: ' ' }],
    }).expect(200, { list: 'keys', columns });
    await get('keys').expect(200, { list: 'keys', columns });
    await get('requests').expect(200, { list: 'requests', columns: null });

    // A second save replaces the first.
    await put('keys', { columns: [{ id: 'key' }] }).expect(200);
    await get('keys').expect(200, { list: 'keys', columns: [{ id: 'key' }] });
  });

  it('resets a list to its default columns', async () => {
    await put('requests', { columns: [{ id: 'status' }] }).expect(200);
    await api()
      .delete('/api/v1/list-views/requests')
      .set('x-api-key', TEST_API_KEY)
      .expect(200, { list: 'requests', columns: null });
    await get('requests').expect(200, { list: 'requests', columns: null });
  });

  it('refuses a list that does not exist', async () => {
    await get('models').expect(404);
    await put('models', { columns: [] }).expect(404);
  });

  it.each([
    ['an id listed twice', { columns: [{ id: 'key' }, { id: 'key' }] }],
    ['an invalid tag name', { columns: [{ id: 'tag:Bad Name' }] }],
    ['an id that is not a column', { columns: [{ id: 'drop table' }] }],
    ['a heading over 40 characters', { columns: [{ id: 'key', label: 'x'.repeat(41) }] }],
    ['an unknown field', { columns: [{ id: 'key', width: 120 }] }],
    ['no columns field', {}],
    [
      'more than 60 columns',
      { columns: Array.from({ length: 61 }, (_, i) => ({ id: `tag:n${i}` })) },
    ],
  ])('refuses %s', async (_case, body) => {
    await put('keys', body).expect(400);
  });
});
