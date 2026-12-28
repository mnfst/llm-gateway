import 'reflect-metadata';
import { NotFoundException } from '@nestjs/common';
import { plainToInstance } from 'class-transformer';
import { validateSync } from 'class-validator';
import { ConnectionModelsController } from './connection-models.controller';
import { ConnectionModelsDto, ModelSelectionsDto } from './dto/model-selection.dto';

describe('ConnectionModelsController', () => {
  const selection = {
    read: jest.fn(async (_tenant: string | null, id: string) => (id === 'c1' ? 'models' : null)),
    apply: jest.fn(),
  };
  const controller = new ConnectionModelsController(selection as never);
  const ctx = { tenantId: 't1', userId: 'u1' };

  it('reads and replaces the models of a connection', async () => {
    expect(await controller.read(ctx, 'c1')).toBe('models');
    expect(await controller.replace(ctx, 'c1', { models: ['a'] })).toBe('models');
    expect(selection.apply).toHaveBeenCalledWith('t1', [{ connection_id: 'c1', models: ['a'] }]);
  });

  it('answers 404 for a connection of nobody', async () => {
    await expect(controller.read(ctx, 'c2')).rejects.toThrow(NotFoundException);
    const nobody = { tenantId: null, userId: 'u1' };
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
});
