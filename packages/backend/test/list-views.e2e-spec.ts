/**
 * The columns of the dashboard lists, against a real database:
 * GET, PATCH and DELETE /api/v1/list-views/:list. Every tag name in use is a
 * column unless the tenant hid it, a tag that appears later gets its column in
 * a view that was already arranged, and a reset drops the arrangement.
 */
import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { createTestApp, TEST_API_KEY } from './helpers';

let app: INestApplication;

const api = () => request(app.getHttpServer());
const get = (list: string) =>
  api().get(`/api/v1/list-views/${list}`).set('x-api-key', TEST_API_KEY);
const patch = (list: string, body: object) =>
  api().patch(`/api/v1/list-views/${list}`).set('x-api-key', TEST_API_KEY).send(body);
const reset = (list: string) =>
  api().delete(`/api/v1/list-views/${list}`).set('x-api-key', TEST_API_KEY);
const ids = (columns: Array<{ id: string }>) => columns.map((column) => column.id);
const createKey = (name: string, tags: Record<string, string>, platform?: string) =>
  api()
    .post('/api/v1/agents')
    .set('x-api-key', TEST_API_KEY)
    .send({ name, tags, ...(platform ? { agent_platform: platform } : {}) })
    .expect(201);

beforeAll(async () => {
  app = await createTestApp();
  await createKey('view-writer', { team: 'content', client: 'acme' }, 'openclaw');
  await createKey('view-judge', { team: 'growth' });
});

afterAll(async () => {
  await app.close();
});

describe('list views', () => {
  it('requires a credential', async () => {
    await api().get('/api/v1/list-views/keys').expect(401);
  });

  it('gives every tag name a column until the list is arranged', async () => {
    const { body } = await get('keys').expect(200);
    expect(body).toMatchObject({ list: 'keys', customized: false, saved: null });
    expect(ids(body.columns)).toEqual([
      'key',
      'platform',
      'tag:client',
      'tag:team',
      'requests',
      'tokens',
      'cost',
      'last_active',
    ]);
    expect(body.hidden).toEqual([]);
    const requests = (await get('requests').expect(200)).body;
    expect(ids(requests.columns)).toEqual(
      expect.arrayContaining(['status', 'tag:client', 'tag:team']),
    );
  });

  it('hides, renames and moves columns, per list, and keeps new tags coming', async () => {
    const hidden = (await patch('keys', { action: 'hide', column: 'client' }).expect(200)).body;
    expect(hidden.customized).toBe(true);
    expect(ids(hidden.columns)).not.toContain('tag:client');
    expect(ids(hidden.hidden)).toEqual(['tag:client']);

    const renamed = (
      await patch('keys', { action: 'rename', column: 'tag:team', label: '  Team ' }).expect(200)
    ).body;
    expect(renamed.columns).toContainEqual({ id: 'tag:team', label: 'Team' });

    const moved = (
      await patch('keys', { action: 'move', column: 'cost', after: 'key' }).expect(200)
    ).body;
    expect(ids(moved.columns).slice(0, 2)).toEqual(['key', 'cost']);

    // The other list was not touched.
    expect((await get('requests').expect(200)).body.customized).toBe(false);

    // A tag name that appears after the list was arranged gets its column,
    // with the other tag columns; the hidden one stays hidden.
    await createKey('view-poster', { workflow: 'links' });
    const later = (await get('keys').expect(200)).body;
    expect(ids(later.columns)).toEqual([
      'key',
      'cost',
      'platform',
      'tag:team',
      'tag:workflow',
      'requests',
      'tokens',
      'last_active',
    ]);
    expect(later.columns).toContainEqual({ id: 'tag:team', label: 'Team' });

    const shown = (await patch('keys', { action: 'show', column: 'client' }).expect(200)).body;
    expect(ids(shown.columns)).toContain('tag:client');
  });

  it('keeps both changes when two arrive at once', async () => {
    await reset('keys').expect(200);
    await Promise.all([
      patch('keys', { action: 'hide', column: 'tokens' }).expect(200),
      patch('keys', { action: 'hide', column: 'cost' }).expect(200),
    ]);
    const { body } = await get('keys').expect(200);
    expect(ids(body.hidden)).toEqual(expect.arrayContaining(['tokens', 'cost']));
  });

  it('resets a list to the columns of a list nobody arranged', async () => {
    const { body } = await reset('keys').expect(200);
    expect(body).toMatchObject({ customized: false, saved: null });
    expect(ids(body.columns)).toContain('tag:client');
    expect((await get('keys').expect(200)).body.customized).toBe(false);
  });

  it('refuses a list that does not exist', async () => {
    await get('providers').expect(404);
    await patch('providers', { action: 'hide', column: 'cost' }).expect(404);
    await reset('providers').expect(404);
  });

  it('arranges the Models page, whose columns no tag joins', async () => {
    const { body } = await get('models').expect(200);
    expect(ids(body.columns)).toEqual([
      'model',
      'provider',
      'payment',
      'price',
      'usage',
      'context',
      'features',
      'action',
    ]);
    const hidden = await patch('models', { action: 'hide', column: 'Features' }).expect(200);
    expect(ids(hidden.body.hidden)).toEqual(['features']);
    await patch('models', { action: 'hide', column: 'action' }).expect(400);
    await reset('models').expect(200);
  });

  it.each([
    ['a column the list does not have', { action: 'hide', column: 'nope' }, 'There is no column'],
    ['hiding the key column', { action: 'hide', column: 'key' }, 'always shows'],
    [
      'a heading over 40 characters',
      { action: 'rename', column: 'cost', label: 'x'.repeat(41) },
      '40',
    ],
    ['a move without a destination', { action: 'move', column: 'cost' }, 'exactly one'],
    [
      'a move next to a column that is not there',
      { action: 'move', column: 'cost', before: 'nope' },
      'nope',
    ],
    ['an unknown action', { action: 'delete', column: 'cost' }, 'action'],
    ['an unknown field', { action: 'hide', column: 'cost', width: 120 }, 'width'],
    ['no column', { action: 'hide' }, 'column'],
  ])('refuses %s with a sentence', async (_case, body, sentence) => {
    const res = await patch('keys', body).expect(400);
    expect(JSON.stringify(res.body.message)).toContain(sentence);
  });
});
