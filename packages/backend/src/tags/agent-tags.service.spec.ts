import { BadRequestException, NotFoundException } from '@nestjs/common';
import { AgentTagsService } from './agent-tags.service';

type AgentRow = {
  id: string;
  name: string;
  tags: Record<string, string> | null;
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
  const tenantTags = {
    upsert: jest.fn().mockResolvedValue(undefined),
    forgetUnusedAfterWrite: jest.fn().mockResolvedValue(undefined),
  };
  const service = new AgentTagsService(dataSource as never, tenantTags as never);
  return { service, selectQb, updates, tenantTags, manager, dataSource };
}

const bulkA: AgentRow = { id: 'a', name: 'bulk-a', tags: { team: 'x' } };
const bulkB: AgentRow = { id: 'b', name: 'bulk-b', tags: null };

describe('AgentTagsService.bulkUpdate', () => {
  it('sets a tag on every listed key in one transaction and records the pair', async () => {
    const { service, selectQb, updates, tenantTags, manager } = setup([bulkA, bulkB]);
    await expect(
      service.bulkUpdate('t1', { agents: ['bulk-a', 'bulk-b', 'bulk-a'], set: { project: ' x ' } }),
    ).resolves.toEqual({ updated: 2, changed: 2 });
    expect(selectQb.setLock).toHaveBeenCalledWith('pessimistic_write');
    expect(selectQb.orderBy).toHaveBeenCalledWith('a.id');
    expect(selectQb.andWhere).toHaveBeenCalledWith('a.name IN (:...names)', {
      names: ['bulk-a', 'bulk-b'],
    });
    expect(selectQb.andWhere).toHaveBeenCalledWith('a.is_playground = false');
    expect(updates.map((u) => [u.where, (u.set as { tags: unknown }).tags])).toEqual([
      [{ id: 'a' }, { team: 'x', project: 'x' }],
      [{ id: 'b' }, { project: 'x' }],
    ]);
    expect((updates[0]!.set as { updated_at: () => string }).updated_at()).toBe('NOW()');
    expect(tenantTags.upsert).toHaveBeenCalledWith('t1', { project: 'x' }, manager);
  });

  it('unsets names without recording anything', async () => {
    const { service, updates, tenantTags } = setup([bulkA]);
    await expect(
      service.bulkUpdate('t1', { agents: ['bulk-a'], unset: ['team'] }),
    ).resolves.toEqual({ updated: 1, changed: 1 });
    expect((updates[0]!.set as { tags: unknown }).tags).toEqual({});
    expect(tenantTags.upsert).not.toHaveBeenCalled();
  });

  it('forgets the dropped pairs after the transaction, never inside it', async () => {
    const { service, tenantTags, dataSource } = setup([
      { id: 'a', name: 'bulk-a', tags: { team: 'x', project: 'old' } },
      { id: 'b', name: 'bulk-b', tags: { team: 'y' } },
    ]);
    let inTransaction = false;
    const runTransaction = dataSource.transaction.getMockImplementation()!;
    dataSource.transaction.mockImplementation(async (cb: (m: unknown) => unknown) => {
      inTransaction = true;
      try {
        return await runTransaction(cb);
      } finally {
        inTransaction = false;
      }
    });
    tenantTags.forgetUnusedAfterWrite.mockImplementation(async () => {
      expect(dataSource.transaction).toHaveBeenCalledTimes(1);
      expect(inTransaction).toBe(false);
    });
    await service.bulkUpdate('t1', {
      agents: ['bulk-a', 'bulk-b'],
      set: { project: 'new' },
      unset: ['team'],
    });
    expect(tenantTags.forgetUnusedAfterWrite).toHaveBeenCalledWith('t1', [
      ['team', 'x'],
      ['project', 'old'],
      ['team', 'y'],
    ]);
  });

  it('writes no row for a key whose tags stay the same', async () => {
    const { service, updates } = setup([bulkA, bulkB]);
    // bulk-a already has team: x; only bulk-b is written, so bulk-a keeps its updated_at.
    await service.bulkUpdate('t1', { agents: ['bulk-a', 'bulk-b'], set: { team: 'x' } });
    expect(updates.map((u) => u.where)).toEqual([{ id: 'b' }]);
  });

  it('records only the set pairs that no unset name removes', async () => {
    const { service, tenantTags, manager } = setup([bulkB]);
    await service.bulkUpdate('t1', {
      agents: ['bulk-b'],
      set: { project: 'x', team: 'y' },
      unset: ['team'],
    });
    expect(tenantTags.upsert).toHaveBeenCalledWith('t1', { project: 'x' }, manager);
  });

  it('counts only the keys whose tags changed', async () => {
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

  it('refuses the whole batch when one key would pass the tag ceiling', async () => {
    const full = {
      ...bulkA,
      tags: Object.fromEntries(Array.from({ length: 100 }, (_, i) => [`n${i}`, 'v'])),
    };
    const { service, updates, tenantTags } = setup([bulkB, full]);
    await expect(
      service.bulkUpdate('t1', { agents: ['bulk-a', 'bulk-b'], set: { fresh: 'v' } }),
    ).rejects.toThrow(
      new BadRequestException('Key "bulk-a" would hold 101 tags. A key holds at most 100.'),
    );
    expect(updates).toEqual([]);
    expect(tenantTags.upsert).not.toHaveBeenCalled();
  });
});
