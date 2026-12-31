import 'reflect-metadata';
import { BadRequestException, NotFoundException } from '@nestjs/common';
import { plainToInstance } from 'class-transformer';
import { validateSync } from 'class-validator';
import { ConnectionModelsController } from './connection-models.controller';
import { ConnectionModelsDto, ModelSelectionsDto } from './dto/model-selection.dto';

describe('ConnectionModelsController', () => {
  const selection = {
    read: jest.fn(async (_tenant: string | null, id: string) => (id === 'c1' ? 'models' : null)),
    apply: jest.fn().mockResolvedValue({ changes: [], undo: null }),
  };
  const removal = {
    remove: jest.fn().mockResolvedValue({ changes: [], undo: null }),
    eraseHistory: jest.fn().mockResolvedValue(undefined),
  };
  const controller = new ConnectionModelsController(selection as never, removal as never);
  const ctx = { tenantId: 't1', userId: 'u1' };
  const nobody = { tenantId: null, userId: 'u1' };

  it('reads and replaces the models of a connection', async () => {
    expect(await controller.read(ctx, 'c1')).toBe('models');
    selection.read.mockResolvedValueOnce({ id: 'c1' } as never);
    expect(
      await controller.replace(ctx, 'c1', { models: ['a'], without_replacement: true }),
    ).toEqual({ id: 'c1', changes: [], undo: null });
    expect(selection.apply).toHaveBeenCalledWith(
      't1',
      [{ connection_id: 'c1', models: ['a'] }],
      { without_replacement: true },
      'u1',
    );
  });

  it('answers 404 for a connection of nobody', async () => {
    await expect(controller.read(ctx, 'c2')).rejects.toThrow(NotFoundException);
    await expect(controller.replace(nobody, 'c1', { models: null })).rejects.toThrow(
      NotFoundException,
    );
  });

  it('wants "models" said, null included', () => {
    const errors = (raw: object) => validateSync(plainToInstance(ConnectionModelsDto, raw)).length;
    expect([errors({ models: null }), errors({ models: [] }), errors({})]).toEqual([0, 0, 1]);
    const changes = plainToInstance(ModelSelectionsDto, { changes: [{ connection_id: 'c' }] });
    expect(validateSync(changes)).toHaveLength(0);
  });

  it('checks each replacement a change of models carries', () => {
    const route = { provider: 'openai', authType: 'api_key', model: 'a' };
    const use = {
      key: 'k',
      where: 'tier',
      where_name: 'default',
      role: 'primary',
      position: 0,
      route,
    };
    const errors = (replacement: object) =>
      validateSync(
        plainToInstance(ConnectionModelsDto, { models: [], replacements: [replacement] }),
      ).length;
    expect(errors({ ...use, to: null })).toBe(0);
    expect(errors({ ...use, where: 'nowhere', to: null })).toBe(1);
  });

  it('removes a connection, and erases its history only when asked to', async () => {
    expect(await controller.remove(ctx, 'c1', { replace_with: null })).toEqual({
      ok: true,
      changes: [],
      undo: null,
    });
    expect(removal.remove).toHaveBeenCalledWith('t1', 'c1', { replace_with: null }, 'u1');
    await expect(controller.remove(nobody, 'c1', {})).rejects.toThrow(NotFoundException);

    await expect(controller.eraseHistory(ctx, 'c1')).rejects.toThrow(BadRequestException);
    await expect(controller.eraseHistory(nobody, 'c1', 'true')).rejects.toThrow(NotFoundException);
    expect(await controller.eraseHistory(ctx, 'c1', 'true')).toEqual({ ok: true });
    expect(removal.eraseHistory).toHaveBeenCalledWith('t1', 'c1');
  });
});
