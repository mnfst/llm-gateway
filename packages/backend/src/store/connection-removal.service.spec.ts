import { BadRequestException, NotFoundException } from '@nestjs/common';
import { ConnectionRemovalService } from './connection-removal.service';

describe('ConnectionRemovalService', () => {
  const row = { id: 'c1', provider: 'openai', auth_type: 'api_key', label: 'Work' };
  const account = {
    keys: [{ name: 'k', allowed: null, connections: ['c1', 'c2'] }],
    choices: [{ provider: 'openai', authType: 'api_key', model: 'a', connections: ['c1'] }],
    uses: [],
  };
  const settled = { changes: [{ key: 'k' }], undo: { id: 'u' }, agentIds: ['a1'] };
  let manager: { findOne: jest.Mock };
  let repo: { findOne: jest.Mock };
  let providers: Record<string, jest.Mock>;
  let impact: Record<string, jest.Mock>;
  let service: ConnectionRemovalService;

  beforeEach(() => {
    manager = { findOne: jest.fn().mockResolvedValue(row) };
    repo = { findOne: jest.fn() };
    const dataSource = {
      transaction: (run: (m: unknown) => unknown) => run(manager),
      getRepository: () => repo,
    };
    providers = {
      removeConnection: jest.fn(),
      releaseLabel: jest.fn(),
      recalculateTiersForTenant: jest.fn(),
      eraseHistory: jest.fn(),
    };
    impact = {
      load: jest.fn().mockResolvedValue(account),
      settle: jest.fn().mockResolvedValue(settled),
      changed: jest.fn(),
    };
    service = new ConnectionRemovalService(
      dataSource as never,
      providers as never,
      impact as never,
    );
  });

  it('settles the uses without the connection, then removes it', async () => {
    expect(await service.remove('t1', 'c1', { replace_with: null }, 'u1')).toEqual({
      changes: settled.changes,
      undo: settled.undo,
    });
    const [, , , after, fix] = impact.settle.mock.calls[0];
    expect(after.choices[0].connections).toEqual([]);
    expect(after.keys[0].connections).toEqual(['c2']);
    expect(fix).toEqual({ replace_with: null });
    expect(providers.removeConnection).toHaveBeenCalledWith('t1', row, manager);
    expect(providers.releaseLabel).toHaveBeenCalledWith('t1', row);
    expect(impact.changed).toHaveBeenCalledWith('t1', settled, 'u1');
  });

  it('answers 404 for a connection already removed or of another account', async () => {
    manager.findOne.mockResolvedValue(null);
    await expect(service.remove('t1', 'c1')).rejects.toThrow(NotFoundException);
    expect(providers.removeConnection).not.toHaveBeenCalled();
  });

  it('erases the history of a removed connection only', async () => {
    repo.findOne.mockResolvedValueOnce(null);
    await expect(service.eraseHistory('t1', 'c1')).rejects.toThrow(NotFoundException);
    repo.findOne.mockResolvedValueOnce({ ...row, removed_at: null });
    await expect(service.eraseHistory('t1', 'c1')).rejects.toThrow(BadRequestException);
    const removed = { ...row, removed_at: '2026-12-28' };
    repo.findOne.mockResolvedValueOnce(removed);
    await service.eraseHistory('t1', 'c1');
    expect(providers.eraseHistory).toHaveBeenCalledWith('t1', removed);
  });
});
