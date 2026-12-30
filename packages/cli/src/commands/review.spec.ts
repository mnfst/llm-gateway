import { run, USAGE } from '../index';
import { fetchStub, makeIo } from '../../test/helpers';

const HOST = 'http://localhost:2099';
const BASE = `${HOST}/api/v1/workflow-reviews`;
const REVIEW = {
  id: 'review-1',
  agent_name: 'my-app',
  request_id: 'req-1',
  node_id: 'decision-1',
  status: 'pending',
  chars: 14,
  created_at: '2026-12-30T10:00:00.000Z',
  decided_at: null,
};
const DETAIL = { ...REVIEW, text: 'Refund granted' };
const LISTED = { reviews: [REVIEW], pending: 1 };

function authedIo(replies: Array<{ status: number; body: unknown }>) {
  const stub = fetchStub(replies);
  const io = makeIo({
    env: { MANIFEST_URL: HOST, MANIFEST_API_KEY: 'env-key' },
    fetchImpl: stub.impl,
  });
  return { io, calls: stub.calls };
}

const sent = (call: { body?: string }) => JSON.parse(String(call.body));

describe('review', () => {
  it('is in the help, with the flags the commands accept', () => {
    expect(USAGE).toContain(
      'mnfst review list [--status pending|approved|rejected|expired] [--agent <name>] [--limit <1-100>]',
    );
    expect(USAGE).toContain('mnfst review show <review-id>');
    expect(USAGE).toContain('mnfst review approve <review-id>');
    expect(USAGE).toContain('mnfst review reject <review-id> --yes');
  });

  describe('list', () => {
    it('prints the reviews and how many are waiting', async () => {
      const { io, calls } = authedIo([{ status: 200, body: LISTED }]);
      expect(await run(io, ['review', 'list'])).toBe(0);
      expect(calls[0]).toMatchObject({ url: BASE, method: 'GET' });
      expect(io.lastJson()).toEqual(LISTED);
    });

    it('sends the filters, the key name slugified', async () => {
      const { io, calls } = authedIo([{ status: 200, body: LISTED }]);
      const argv = ['review', 'list', '--status', 'pending', '--agent', 'My App', '--limit', '5'];
      expect(await run(io, argv)).toBe(0);
      const url = new URL(calls[0]!.url);
      expect(url.pathname).toBe('/api/v1/workflow-reviews');
      expect(Object.fromEntries(url.searchParams)).toEqual({
        status: 'pending',
        agent_name: 'my-app',
        limit: '5',
      });
    });

    it.each(['pending', 'approved', 'rejected', 'expired'])(
      'accepts --status %s',
      async (status) => {
        const { io, calls } = authedIo([{ status: 200, body: LISTED }]);
        expect(await run(io, ['review', 'list', '--status', status])).toBe(0);
        expect(calls[0]!.url).toBe(`${BASE}?status=${status}`);
      },
    );

    it('refuses a status that does not exist, before any call', async () => {
      const { io, calls } = authedIo([]);
      expect(await run(io, ['review', 'list', '--status', 'held'])).toBe(1);
      expect(JSON.stringify(io.lastJson())).toContain(
        '--status must be one of: pending, approved, rejected, expired',
      );
      expect(calls).toHaveLength(0);
    });

    it.each(['0', '101', '2.5', 'many'])('refuses --limit %s, before any call', async (limit) => {
      const { io, calls } = authedIo([]);
      expect(await run(io, ['review', 'list', '--limit', limit])).toBe(1);
      expect(JSON.stringify(io.lastJson())).toContain(
        '--limit must be an integer between 1 and 100',
      );
      expect(calls).toHaveLength(0);
    });

    it('takes no positional argument', async () => {
      const { io, calls } = authedIo([]);
      expect(await run(io, ['review', 'list', 'review-1'])).toBe(1);
      expect(calls).toHaveLength(0);
    });
  });

  describe('show', () => {
    it('prints the review with the text of the held answer', async () => {
      const { io, calls } = authedIo([{ status: 200, body: DETAIL }]);
      expect(await run(io, ['review', 'show', 'review-1'])).toBe(0);
      expect(calls[0]).toMatchObject({ url: `${BASE}/review-1`, method: 'GET' });
      expect(io.lastJson()).toEqual(DETAIL);
    });

    it('escapes the id in the path', async () => {
      const { io, calls } = authedIo([{ status: 200, body: DETAIL }]);
      expect(await run(io, ['review', 'show', 'a/b c'])).toBe(0);
      expect(calls[0]!.url).toBe(`${BASE}/a%2Fb%20c`);
    });

    it('needs an id', async () => {
      const { io, calls } = authedIo([]);
      expect(await run(io, ['review', 'show'])).toBe(1);
      expect(JSON.stringify(io.lastJson())).toContain('<review-id>');
      expect(calls).toHaveLength(0);
    });

    it('exits 1 with what the server says for a review that does not exist', async () => {
      const { io } = authedIo([{ status: 404, body: { message: 'Review not found' } }]);
      expect(await run(io, ['review', 'show', 'nope'])).toBe(1);
      expect(JSON.stringify(io.lastJson())).toContain('Review not found');
    });
  });

  describe('approve', () => {
    it('releases the answer and prints the review', async () => {
      const approved = { ...DETAIL, status: 'approved', decided_at: '2026-12-30T11:00:00.000Z' };
      const { io, calls } = authedIo([{ status: 200, body: approved }]);
      expect(await run(io, ['review', 'approve', 'review-1'])).toBe(0);
      expect(calls[0]).toMatchObject({ url: `${BASE}/review-1/decision`, method: 'POST' });
      expect(sent(calls[0]!)).toEqual({ decision: 'approve' });
      expect(io.lastJson()).toEqual(approved);
    });

    it('needs an id', async () => {
      const { io, calls } = authedIo([]);
      expect(await run(io, ['review', 'approve'])).toBe(1);
      expect(calls).toHaveLength(0);
    });

    it('exits 1 with what the server says when the answer is no longer waiting', async () => {
      const { io } = authedIo([
        { status: 409, body: { message: 'This answer is no longer waiting: rejected' } },
      ]);
      expect(await run(io, ['review', 'approve', 'review-1'])).toBe(1);
      expect(JSON.stringify(io.lastJson())).toContain('This answer is no longer waiting: rejected');
    });
  });

  describe('reject', () => {
    it('keeps the answer back with --yes and prints the review', async () => {
      const rejected = { ...REVIEW, status: 'rejected', text: null };
      const { io, calls } = authedIo([{ status: 200, body: rejected }]);
      expect(await run(io, ['review', 'reject', 'review-1', '--yes'])).toBe(0);
      expect(calls[0]).toMatchObject({ url: `${BASE}/review-1/decision`, method: 'POST' });
      expect(sent(calls[0]!)).toEqual({ decision: 'reject' });
      expect(io.lastJson()).toEqual(rejected);
    });

    it('refuses without --yes, before any call: the answer would be deleted for good', async () => {
      const { io, calls } = authedIo([]);
      expect(await run(io, ['review', 'reject', 'review-1'])).toBe(1);
      expect(JSON.stringify(io.lastJson())).toContain(
        'Refusing to keep this answer back (it is deleted for good) without --yes',
      );
      expect(calls).toHaveLength(0);
    });

    it('needs an id', async () => {
      const { io, calls } = authedIo([]);
      expect(await run(io, ['review', 'reject', '--yes'])).toBe(1);
      expect(JSON.stringify(io.lastJson())).toContain('<review-id>');
      expect(calls).toHaveLength(0);
    });
  });
});
