import { run, USAGE } from '../index';
import { fetchStub, makeIo } from '../../test/helpers';

const HOST = 'http://localhost:2099';
const BASE = `${HOST}/api/v1/routing/my-app/workflow`;
const DEFINITION = { version: 1, start: 'request', nodes: [{ id: 'request', type: 'start' }] };

function authedIo(replies: Array<{ status: number; body: unknown }>) {
  const stub = fetchStub(replies);
  const io = makeIo({
    env: { MANIFEST_URL: HOST, MANIFEST_API_KEY: 'env-key' },
    fetchImpl: stub.impl,
  });
  return { io, calls: stub.calls };
}

describe('workflow without a switch', () => {
  it('has no switch any more: a saved workflow always runs', async () => {
    expect(USAGE).not.toMatch(/workflow (enable|disable)/);
    expect(USAGE).not.toContain('switched on');
    for (const verb of ['enable', 'disable']) {
      const { io, calls } = authedIo([]);
      expect(await run(io, ['workflow', verb, 'my-app'])).toBe(1);
      expect(io.lastJson()).toMatchObject({ error: 'unknown_command' });
      expect(calls).toHaveLength(0);
    }
  });

  it('says where a custom tier stands in the workflow', () => {
    expect(USAGE).toMatch(/custom tiers, the branches of a key's routing workflow/);
    expect(USAGE).toMatch(/create adds a branch to it, refused with 409/);
  });

  describe('reset', () => {
    const WORKED_OUT = { saved: false, definition: DEFINITION, issues: [], updated_at: null };

    it('removes the saved workflow and prints the one worked out from the routing', async () => {
      const { io, calls } = authedIo([{ status: 200, body: WORKED_OUT }]);
      expect(await run(io, ['workflow', 'reset', 'My App', '--yes'])).toBe(0);
      expect(calls).toHaveLength(1);
      expect(calls[0]).toMatchObject({ url: BASE, method: 'DELETE' });
      expect(io.lastJson()).toEqual(WORKED_OUT);
    });

    it('needs --yes and a key, before any call', async () => {
      const { io, calls } = authedIo([]);
      expect(await run(io, ['workflow', 'reset', 'my-app'])).toBe(1);
      expect(io.lastJson()).toMatchObject({
        error: 'confirmation_required',
        message: 'Refusing to remove the saved workflow of "my-app" without --yes',
      });
      expect(await run(io, ['workflow', 'reset', '--yes'])).toBe(1);
      expect(io.lastJson()).toMatchObject({ error: 'missing_argument' });
      expect(calls).toHaveLength(0);
    });

    it('surfaces an unknown key', async () => {
      const { io } = authedIo([
        { status: 404, body: { statusCode: 404, message: 'Agent "my-app" not found' } },
      ]);
      expect(await run(io, ['workflow', 'reset', 'my-app', '--yes'])).toBe(1);
      expect(io.lastJson()).toMatchObject({ message: 'Agent "my-app" not found', status: 404 });
    });
  });
});
