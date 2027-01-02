import { IsNull, QueryFailedError, type Repository } from 'typeorm';
import { serverRow } from '../../test/mcp-fixtures';
import { settlePendingWork } from '../common/utils/pending-work';
import type { McpServerConnection } from '../entities/mcp-server.entity';
import type { McpUpstreamService } from './mcp-upstream.service';
import { McpServersService } from './mcp-servers.service';
import { McpUpstreamError } from './upstream-error';

const URL_OK = 'https://mcp.example.com/mcp';

function setup(stored: McpServerConnection | null = serverRow()) {
  const repo = {
    find: jest.fn().mockResolvedValue([]),
    findOne: jest.fn().mockResolvedValue(stored),
    insert: jest.fn().mockResolvedValue(undefined),
    update: jest.fn().mockResolvedValue({ affected: 1 }),
    delete: jest.fn().mockResolvedValue(undefined),
  };
  const upstream = {
    listTools: jest.fn().mockResolvedValue({ tools: [{ name: 'a' }], invalid: [], era: 'modern' }),
  };
  const service = new McpServersService(
    repo as unknown as Repository<McpServerConnection>,
    upstream as unknown as McpUpstreamService,
  );
  return { repo, upstream, service };
}

const uniqueViolation = new QueryFailedError(
  'INSERT',
  [],
  Object.assign(new Error('duplicate'), { code: '23505', table: 'mcp_servers' }),
);

describe('McpServersService', () => {
  beforeAll(() => {
    process.env['BETTER_AUTH_SECRET'] ??= 'a-secret-of-more-than-32-characters!!';
  });

  it('lists the servers of the tenant', async () => {
    const { repo, service } = setup();
    repo.find.mockResolvedValue([serverRow()]);
    expect(await service.list('t1')).toMatchObject([{ id: 's1', tool_count: 3 }]);
    expect(repo.find.mock.calls[0][0].where).toEqual({ tenant_id: 't1' });
    expect(await service.list(null)).toEqual([]);
  });

  it('answers 404 without a tenant or a row', async () => {
    await expect(setup(null).service.get('t1', 'nope')).rejects.toThrow('MCP server not found');
    const { repo, service } = setup();
    await expect(service.get(null, 's1')).rejects.toThrow('MCP server not found');
    expect(repo.findOne).not.toHaveBeenCalled();
  });

  describe('create', () => {
    it('stores the server encrypted, then reads its tools', async () => {
      const { repo, upstream, service } = setup();
      await service.create('t1', { name: 'My Server', url: URL_OK, token: 'top-secret' });
      const [row] = repo.insert.mock.calls[0];
      expect(row).toMatchObject({
        tenant_id: 't1',
        slug: 'my-server',
        auth_type: 'bearer',
        header_names: ['Authorization'],
      });
      expect(JSON.stringify(row)).not.toContain('top-secret');
      expect(upstream.listTools).toHaveBeenCalledTimes(1);
      expect(repo.update).toHaveBeenLastCalledWith(
        expect.objectContaining({ id: 's1', url: URL_OK }),
        expect.objectContaining({ tools: [{ name: 'a' }], last_error: null }),
      );
    });

    it('guesses the way to sign in, and numbers a prefix in use', async () => {
      const { repo, service } = setup();
      repo.find.mockResolvedValue([{ slug: 'demo' }, { slug: 'demo-2' }]);
      await service.create('t1', { name: 'Demo', url: URL_OK, headers: { 'X-K': 'v' } });
      await service.create('t1', { name: 'Demo', url: URL_OK, slug: 'own' });
      expect(repo.insert.mock.calls.map(([row]) => [row.slug, row.auth_type])).toEqual([
        ['demo-3', 'headers'],
        ['own', 'none'],
      ]);
      repo.find.mockResolvedValue(
        Array.from({ length: 50 }, (_, i) => ({ slug: i ? `demo-${i + 1}` : 'demo' })),
      );
      await service.create('t1', { name: 'Demo', url: URL_OK });
      expect(repo.insert.mock.calls[2][0].slug).toBe('demo-51');
    });

    it.each([
      [{ url: 'not a url' }, 'full URL'],
      [{ url: 'ftp://example.com' }, 'must start with'],
      [{ url: 'https://me:pw@example.com/' }, 'not in the URL'],
      [{ url: URL_OK, auth_type: 'none' as const, token: 'x' }, 'bearer authentication only'],
      [{ url: URL_OK, auth_type: 'none' as const, headers: {} }, 'headers authentication only'],
    ])('refuses %j', async (input, message) => {
      const { repo, service } = setup();
      await expect(service.create('t1', { name: 'Demo', ...input })).rejects.toThrow(message);
      expect(repo.insert).not.toHaveBeenCalled();
    });

    it('refuses a private address on Cloud, and an account with no tenant', async () => {
      const { service } = setup();
      await expect(service.create(null, { name: 'Demo', url: URL_OK })).rejects.toThrow(
        'Create a key before',
      );
      const mode = process.env['MANIFEST_MODE'];
      process.env['SKIP_SSRF_VALIDATION'] = 'false';
      process.env['MANIFEST_MODE'] = 'cloud';
      try {
        await expect(
          service.create('t1', { name: 'Demo', url: 'https://127.0.0.1/mcp' }),
        ).rejects.toMatchObject({ status: 400 });
      } finally {
        delete process.env['SKIP_SSRF_VALIDATION'];
        if (mode === undefined) delete process.env['MANIFEST_MODE'];
        else process.env['MANIFEST_MODE'] = mode;
      }
    });

    it('explains a taken prefix, and passes on any other error', async () => {
      const { repo, service } = setup();
      repo.insert.mockRejectedValueOnce(uniqueViolation);
      await expect(
        service.create('t1', { name: 'Demo', url: URL_OK, slug: 'taken' }),
      ).rejects.toThrow('already uses the prefix "taken"');
      repo.insert.mockRejectedValueOnce(new Error('db down'));
      await expect(service.create('t1', { name: 'Demo', url: URL_OK })).rejects.toThrow('db down');
    });
  });

  describe('update', () => {
    const changesOf = (repo: { update: jest.Mock }) => repo.update.mock.calls[0][1];

    it('changes the given fields and keeps the credentials', async () => {
      const { repo, service } = setup();
      await service.update('t1', 's1', { name: 'New', slug: 'new', auth_type: 'bearer' });
      expect(changesOf(repo)).toEqual({ name: 'New', slug: 'new' });
    });

    it('forgets what it read when the address changes', async () => {
      const { repo, service } = setup();
      await service.update('t1', 's1', { url: 'https://mcp.example.com/v2' });
      expect(changesOf(repo)).toEqual({
        url: 'https://mcp.example.com/v2',
        tools: null,
        invalid_tools: [],
        tools_read_at: null,
        protocol_era: null,
      });
    });

    it('never sends the stored credentials to another address', async () => {
      const { repo, service } = setup();
      const url = 'https://other.example.com/mcp';
      await expect(service.update('t1', 's1', { url })).rejects.toThrow(
        'Enter the credentials again',
      );
      expect(repo.update).not.toHaveBeenCalled();
      await service.update('t1', 's1', { url, token: 'new' });
      expect(changesOf(repo)).toMatchObject({ url, auth_type: 'bearer' });
    });

    it('drops the credentials with the authentication, and only reads when nothing changed', async () => {
      const first = setup();
      await first.service.update('t1', 's1', { auth_type: 'none' });
      expect(changesOf(first.repo)).toEqual({
        auth_type: 'none',
        credentials_encrypted: null,
        header_names: [],
      });
      const second = setup();
      await second.service.update('t1', 's1', { url: URL_OK });
      expect(second.repo.update.mock.calls[0][1]).toEqual({
        refresh_attempted_at: expect.any(Date),
      });
    });
  });

  it('deletes within the tenant', async () => {
    const { repo, service } = setup();
    await service.remove('t1', 's1');
    expect(repo.delete).toHaveBeenCalledWith({ id: 's1', tenant_id: 't1' });
  });

  it('keeps the last list when a read fails, and stores the reason', async () => {
    const { repo, upstream, service } = setup(serverRow({ credentials_encrypted: null }));
    upstream.listTools.mockRejectedValueOnce(new McpUpstreamError('It is down.'));
    await service.refresh('t1', 's1');
    expect(repo.update).toHaveBeenLastCalledWith(
      { id: 's1', url: URL_OK, credentials_encrypted: IsNull() },
      { last_error: 'It is down.' },
    );
    upstream.listTools.mockRejectedValueOnce('odd');
    await service.refresh('t1', 's1');
    expect(repo.update.mock.lastCall?.[1]).toEqual({ last_error: 'odd' });
  });

  describe('refreshStale', () => {
    it('reads only old lists, and only when it claims them', async () => {
      const { repo, upstream, service } = setup();
      service.refreshStale([serverRow({ refresh_attempted_at: new Date() })]);
      await settlePendingWork(1000);
      expect(repo.update).not.toHaveBeenCalled();

      service.refreshStale([serverRow({ refresh_attempted_at: new Date(0) })]);
      await settlePendingWork(1000);
      expect(upstream.listTools).toHaveBeenCalledTimes(1);

      repo.update.mockResolvedValueOnce({ affected: 0 });
      service.refreshStale([serverRow()]);
      await settlePendingWork(1000);
      expect(upstream.listTools).toHaveBeenCalledTimes(1);
    });

    it('survives a database error', async () => {
      const { repo, service } = setup();
      const warn = jest.spyOn(service['logger'], 'warn').mockImplementation();
      repo.update.mockRejectedValueOnce(new Error('db down'));
      service.refreshStale([serverRow()]);
      await settlePendingWork(1000);
      expect(warn).toHaveBeenCalledWith(expect.stringContaining('db down'));
    });
  });
});
