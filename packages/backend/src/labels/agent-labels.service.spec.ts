import { BadRequestException, NotFoundException } from '@nestjs/common';
import { AgentLabelsService } from './agent-labels.service';

type AgentRow = {
  id: string;
  name: string;
  labels: Record<string, string> | null;
  allowed_labels: Record<string, string[]> | null;
  agent_platform?: string | null;
};

function setup(agents: AgentRow[]) {
  const selectQb = {
    setLock: jest.fn().mockReturnThis(),
    orderBy: jest.fn().mockReturnThis(),
    where: jest.fn().mockReturnThis(),
    andWhere: jest.fn().mockReturnThis(),
    getMany: jest.fn().mockResolvedValue(agents),
  };
  const updates: Array<{ set: unknown; where: unknown }> = [];
  const manager = {
    getRepository: jest.fn().mockReturnValue({ createQueryBuilder: () => selectQb }),
    createQueryBuilder: jest.fn(() => {
      const entry: { set: unknown; where: unknown } = { set: null, where: null };
      const qb: Record<string, jest.Mock> = {
        update: jest.fn().mockReturnThis(),
        set: jest.fn((value: unknown): unknown => {
          entry.set = value;
          return qb;
        }),
        where: jest.fn((_sql: string, params: unknown): unknown => {
          entry.where = params;
          return qb;
        }),
        execute: jest.fn(async () => {
          updates.push(entry);
          return {};
        }),
      };
      return qb;
    }),
  };
  const dataSource = { transaction: jest.fn(async (cb: (m: unknown) => unknown) => cb(manager)) };
  const tenantLabels = { upsert: jest.fn().mockResolvedValue(undefined) };
  const service = new AgentLabelsService(dataSource as never, tenantLabels as never);
  return { service, selectQb, updates, tenantLabels, manager, dataSource };
}

const bulkA: AgentRow = { id: 'a', name: 'bulk-a', labels: { team: 'x' }, allowed_labels: {} };
const bulkB: AgentRow = { id: 'b', name: 'bulk-b', labels: null, allowed_labels: null };

describe('AgentLabelsService.bulkUpdate', () => {
  it('sets a label on every listed key in one transaction and records the pair', async () => {
    const { service, selectQb, updates, tenantLabels, manager } = setup([bulkA, bulkB]);
    await expect(
      service.bulkUpdate('t1', { agents: ['bulk-a', 'bulk-b', 'bulk-a'], set: { project: ' x ' } }),
    ).resolves.toEqual({ updated: 2, changed: 2 });
    expect(selectQb.setLock).toHaveBeenCalledWith('pessimistic_write');
    expect(selectQb.orderBy).toHaveBeenCalledWith('a.id');
    expect(selectQb.andWhere).toHaveBeenCalledWith('a.name IN (:...names)', {
      names: ['bulk-a', 'bulk-b'],
    });
    expect(selectQb.andWhere).toHaveBeenCalledWith('a.is_playground = false');
    expect(updates.map((u) => [u.where, (u.set as { labels: unknown }).labels])).toEqual([
      [{ id: 'a' }, { team: 'x', project: 'x' }],
      [{ id: 'b' }, { project: 'x' }],
    ]);
    expect((updates[0]!.set as { updated_at: () => string }).updated_at()).toBe('NOW()');
    expect(tenantLabels.upsert).toHaveBeenCalledWith('t1', { project: 'x' }, manager);
  });

  it('moves each key to a known tool the batch sets, unless it already has it (S9-D6)', async () => {
    const { service, updates } = setup([bulkA, { ...bulkB, agent_platform: 'codex' }]);
    await service.bulkUpdate('t1', { agents: ['bulk-a', 'bulk-b'], set: { tool: 'codex' } });
    expect(updates[0]!.set).toMatchObject({
      labels: { team: 'x', tool: 'codex' },
      agent_platform: 'codex',
      agent_category: 'coding',
    });
    expect(updates[1]!.set).not.toHaveProperty('agent_platform');
  });

  it('leaves the tool alone for an unknown value or a removed tool label', async () => {
    const { service, updates } = setup([{ ...bulkA, labels: { tool: 'codex' } }]);
    await service.bulkUpdate('t1', { agents: ['bulk-a'], set: { tool: 'cursor' } });
    await service.bulkUpdate('t1', { agents: ['bulk-a'], unset: ['tool'] });
    await service.bulkUpdate('t1', { agents: ['bulk-a'], set: { team: 'y' } });
    for (const update of updates) expect(update.set).not.toHaveProperty('agent_platform');
  });

  it('unsets names without recording anything', async () => {
    const { service, updates, tenantLabels } = setup([bulkA]);
    await expect(
      service.bulkUpdate('t1', { agents: ['bulk-a'], unset: ['team'] }),
    ).resolves.toEqual({ updated: 1, changed: 1 });
    expect((updates[0]!.set as { labels: unknown }).labels).toEqual({});
    expect(tenantLabels.upsert).not.toHaveBeenCalled();
  });

  it('counts only the keys whose labels changed', async () => {
    const { service } = setup([bulkA, bulkB]);
    // Neither key carries "client": nothing to remove.
    await expect(
      service.bulkUpdate('t1', { agents: ['bulk-a', 'bulk-b'], unset: ['client'] }),
    ).resolves.toEqual({ updated: 2, changed: 0 });
    // bulk-a already has team: x, so only bulk-b changes.
    await expect(
      service.bulkUpdate('t1', { agents: ['bulk-a', 'bulk-b'], set: { team: 'x' } }),
    ).resolves.toEqual({ updated: 2, changed: 1 });
    // Same number of names, another value: a change.
    const { service: onlyA } = setup([bulkA]);
    await expect(
      onlyA.bulkUpdate('t1', { agents: ['bulk-a'], set: { team: 'y' } }),
    ).resolves.toEqual({ updated: 1, changed: 1 });
  });

  it('refuses a batch with neither set nor unset', async () => {
    const { service, dataSource } = setup([bulkA]);
    await expect(service.bulkUpdate('t1', { agents: ['bulk-a'], unset: [] })).rejects.toThrow(
      new BadRequestException('Send "set", "unset" or both.'),
    );
    expect(dataSource.transaction).not.toHaveBeenCalled();
  });

  it('answers 404 without a tenant', async () => {
    const { service } = setup([]);
    await expect(service.bulkUpdate(null, { agents: ['bulk-a'], set: { a: '1' } })).rejects.toThrow(
      new NotFoundException('Key "bulk-a" not found'),
    );
  });

  it('refuses the whole batch when a key is unknown', async () => {
    const { service, updates } = setup([bulkA]);
    await expect(
      service.bulkUpdate('t1', { agents: ['bulk-a', 'ghost'], set: { a: '1' } }),
    ).rejects.toThrow(new NotFoundException('Key "ghost" not found'));
    await expect(
      setup([]).service.bulkUpdate('t1', { agents: ['x', 'y'], set: { a: '1' } }),
    ).rejects.toThrow(new NotFoundException('Keys "x", "y" not found'));
    expect(updates).toEqual([]);
  });

  it('refuses the whole batch when one key would hold 11 labels', async () => {
    const full = {
      ...bulkA,
      labels: Object.fromEntries(Array.from({ length: 10 }, (_, i) => [`n${i}`, 'v'])),
    };
    const { service, updates, tenantLabels } = setup([bulkB, full]);
    await expect(
      service.bulkUpdate('t1', { agents: ['bulk-a', 'bulk-b'], set: { fresh: 'v' } }),
    ).rejects.toThrow(
      new BadRequestException('Key "bulk-a" would hold 11 labels. A key holds at most 10.'),
    );
    expect(updates).toEqual([]);
    expect(tenantLabels.upsert).not.toHaveBeenCalled();
  });

  it('refuses the whole batch when one key breaks its restriction (C5)', async () => {
    const restricted = { ...bulkB, allowed_labels: { project: ['demo'] } };
    const { service } = setup([restricted]);
    await expect(
      service.bulkUpdate('t1', { agents: ['bulk-b'], set: { project: 'x' } }),
    ).rejects.toThrow(BadRequestException);
  });
});
