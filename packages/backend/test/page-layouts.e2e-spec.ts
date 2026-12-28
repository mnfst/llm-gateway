/**
 * The layout of the dashboard pages, against a real database:
 * GET, PUT, PATCH and DELETE /api/v1/page-layouts/:page. A page nobody
 * arranged shows its default blocks, a save or a change is stored for the
 * tenant, and a reset drops the arrangement.
 */
import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { createTestApp, TEST_API_KEY } from './helpers';

jest.setTimeout(30_000);

let app: INestApplication;

const api = () => request(app.getHttpServer());
const get = (page: string) =>
  api().get(`/api/v1/page-layouts/${page}`).set('x-api-key', TEST_API_KEY);
const put = (page: string, body: object) =>
  api().put(`/api/v1/page-layouts/${page}`).set('x-api-key', TEST_API_KEY).send(body);
const patch = (page: string, body: object) =>
  api().patch(`/api/v1/page-layouts/${page}`).set('x-api-key', TEST_API_KEY).send(body);
const reset = (page: string) =>
  api().delete(`/api/v1/page-layouts/${page}`).set('x-api-key', TEST_API_KEY);
const ids = (blocks: Array<{ id: string }>) => blocks.map((block) => block.id);

const DEFAULT_ORDER = ['stats', 'chart', 'recent_requests', 'model_usage', 'providers', 'keys'];

beforeAll(async () => {
  app = await createTestApp();
});

afterAll(async () => {
  await app.close();
});

describe('page layouts', () => {
  it('requires a credential', async () => {
    await api().get('/api/v1/page-layouts/overview').expect(401);
  });

  it('shows the default blocks, full width, until the page is arranged', async () => {
    const { body } = await get('overview').expect(200);
    expect(body).toMatchObject({
      page: 'overview',
      customized: false,
      columns: 12,
      hidden: [],
      saved: null,
    });
    expect(ids(body.blocks)).toEqual(DEFAULT_ORDER);
    expect(body.blocks[1]).toEqual({ id: 'chart', label: 'Usage chart', span: 12 });
  });

  it('saves a whole layout and reads it back', async () => {
    const saved = (
      await put('overview', {
        blocks: [
          { id: 'chart', span: 8 },
          { id: 'stats', span: 4 },
          { id: 'recent_requests', span: 12 },
          { id: 'model_usage', span: 6 },
          { id: 'providers', span: 6 },
          { id: 'keys', span: 12 },
        ],
        hidden: ['keys'],
      }).expect(200)
    ).body;
    expect(saved.customized).toBe(true);
    expect(saved.blocks.slice(0, 2)).toEqual([
      { id: 'chart', label: 'Usage chart', span: 8 },
      { id: 'stats', label: 'Reliability figures', span: 4 },
    ]);
    expect(saved.hidden).toEqual([{ id: 'keys', label: 'Keys', span: 12 }]);

    const read = (await get('overview').expect(200)).body;
    expect(read).toEqual(saved);
    expect(read.saved.hidden).toEqual(['keys']);
  });

  it('hides, shows, moves and resizes blocks', async () => {
    await reset('overview').expect(200);
    const hidden = (await patch('overview', { action: 'hide', block: 'usage chart' }).expect(200))
      .body;
    expect(hidden.customized).toBe(true);
    expect(ids(hidden.blocks)).not.toContain('chart');
    expect(ids(hidden.hidden)).toEqual(['chart']);

    const shown = (await patch('overview', { action: 'show', block: 'chart' }).expect(200)).body;
    expect(ids(shown.blocks)).toEqual(DEFAULT_ORDER);

    const moved = (
      await patch('overview', { action: 'move', block: 'keys', after: 'stats' }).expect(200)
    ).body;
    expect(ids(moved.blocks).slice(0, 3)).toEqual(['stats', 'keys', 'chart']);
    const first = (
      await patch('overview', { action: 'move', block: 'providers', position: 'first' }).expect(200)
    ).body;
    expect(ids(first.blocks)[0]).toBe('providers');

    const resized = (
      await patch('overview', { action: 'resize', block: 'Model usage', span: 6 }).expect(200)
    ).body;
    expect(resized.blocks).toContainEqual({ id: 'model_usage', label: 'Model usage', span: 6 });
    expect((await get('overview').expect(200)).body).toEqual(resized);
  });

  it('keeps both changes when two arrive at once', async () => {
    await reset('overview').expect(200);
    await Promise.all([
      patch('overview', { action: 'hide', block: 'keys' }).expect(200),
      patch('overview', { action: 'hide', block: 'providers' }).expect(200),
    ]);
    const { body } = await get('overview').expect(200);
    expect(ids(body.hidden)).toEqual(expect.arrayContaining(['keys', 'providers']));
  });

  it('resets a page to the layout of a page nobody arranged', async () => {
    const { body } = await reset('overview').expect(200);
    expect(body).toMatchObject({ customized: false, saved: null, hidden: [] });
    expect(ids(body.blocks)).toEqual(DEFAULT_ORDER);
    expect((await get('overview').expect(200)).body.customized).toBe(false);
  });

  it('refuses a page that does not exist', async () => {
    await get('keys').expect(404);
    await put('keys', { blocks: [] }).expect(404);
    await patch('keys', { action: 'hide', block: 'chart' }).expect(404);
    await reset('keys').expect(404);
  });

  it.each([
    ['a block the page does not have', { action: 'hide', block: 'nope' }, 'Its blocks: stats'],
    ['a resize without a width', { action: 'resize', block: 'chart' }, 'needs a span'],
    [
      'a width under the narrowest of the block',
      { action: 'resize', block: 'chart', span: 3 },
      '6 to 12 columns',
    ],
    ['a width over the page', { action: 'resize', block: 'chart', span: 13 }, 'span'],
    ['a width that is not a whole number', { action: 'resize', block: 'chart', span: 6.5 }, 'span'],
    ['a move without a destination', { action: 'move', block: 'chart' }, 'exactly one'],
    [
      'a move next to a block that is not there',
      { action: 'move', block: 'chart', before: 'nope' },
      'nope',
    ],
    ['an unknown action', { action: 'rename', block: 'chart' }, 'action'],
    ['an unknown field', { action: 'hide', block: 'chart', width: 6 }, 'width'],
    ['no block', { action: 'hide' }, 'block'],
  ])('refuses %s with a sentence', async (_case, body, sentence) => {
    const res = await patch('overview', body).expect(400);
    expect(JSON.stringify(res.body.message)).toContain(sentence);
  });

  it.each([
    ['a body without blocks', { hidden: [] }, 'blocks'],
    ['an unknown field', { blocks: [], columns: 12 }, 'columns'],
    ['a block the page does not have', { blocks: [{ id: 'nope', span: 6 }] }, 'There is no block'],
    [
      'a block listed twice',
      {
        blocks: [
          { id: 'chart', span: 6 },
          { id: 'chart', span: 6 },
        ],
      },
      'listed twice',
    ],
    ['a width the block cannot take', { blocks: [{ id: 'chart', span: 2 }] }, '6 to 12 columns'],
    ['a hidden block the page does not have', { blocks: [], hidden: ['nope'] }, 'nope'],
  ])('refuses to save %s with a sentence', async (_case, body, sentence) => {
    const before = (await get('overview').expect(200)).body;
    const res = await put('overview', body).expect(400);
    expect(JSON.stringify(res.body.message)).toContain(sentence);
    expect((await get('overview').expect(200)).body).toEqual(before);
  });
});
