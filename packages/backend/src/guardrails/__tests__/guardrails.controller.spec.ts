import { BadRequestException, NotFoundException } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { getRepositoryToken } from '@nestjs/typeorm';
import { AgentWorkflow } from '../../entities/agent-workflow.entity';
import { GuardrailConnection } from '../../entities/guardrail-connection.entity';
import { DecisionService } from '../decisions/decision.service';
import { GuardrailCheckService } from '../guardrail-check.service';
import { GuardrailsController } from '../guardrails.controller';
import { GuardrailsService } from '../guardrails.service';

describe('GuardrailsController', () => {
  function setup() {
    const guardrails = {
      list: jest.fn().mockResolvedValue([{ id: 'g1' }]),
      create: jest.fn().mockResolvedValue({ id: 'g1' }),
      update: jest.fn().mockResolvedValue({ id: 'g1', name: 'new' }),
      remove: jest.fn().mockResolvedValue(undefined),
    };
    const checks = { test: jest.fn().mockResolvedValue({ ok: true }) };
    const controller = new GuardrailsController(guardrails as never, checks as never);
    return { controller, guardrails, checks };
  }
  const ctx = { tenantId: 't1', userId: 'u1' };
  const noTenant = { tenantId: null, userId: 'u1' };

  it('is wired with its services and their repositories', async () => {
    const moduleRef = await Test.createTestingModule({
      controllers: [GuardrailsController],
      providers: [
        GuardrailsService,
        GuardrailCheckService,
        DecisionService,
        { provide: getRepositoryToken(GuardrailConnection), useValue: {} },
        { provide: getRepositoryToken(AgentWorkflow), useValue: {} },
      ],
    }).compile();
    expect(moduleRef.get(GuardrailsController)).toBeInstanceOf(GuardrailsController);
    expect(await moduleRef.get(GuardrailsController).list(noTenant)).toEqual([]);
  });

  it('lists the guardrails of the tenant, also for an account without one', async () => {
    const { controller, guardrails } = setup();
    expect(await controller.list(ctx)).toEqual([{ id: 'g1' }]);
    expect(guardrails.list).toHaveBeenCalledWith('t1');
    await controller.list(noTenant);
    expect(guardrails.list).toHaveBeenLastCalledWith(null);
  });

  it('creates a connection for the tenant', async () => {
    const { controller, guardrails } = setup();
    const body = { provider: 'presidio', name: 'PII', settings: {} };
    expect(await controller.create(ctx, body)).toEqual({ id: 'g1' });
    expect(guardrails.create).toHaveBeenCalledWith('t1', body);
  });

  it('asks an account without a tenant to create a key first', () => {
    const { controller, guardrails } = setup();
    expect(() => controller.create(noTenant, {})).toThrow(BadRequestException);
    expect(guardrails.create).not.toHaveBeenCalled();
  });

  it('updates, deletes and tests a connection of the tenant', async () => {
    const { controller, guardrails, checks } = setup();
    expect(await controller.update(ctx, 'g1', { name: 'new' })).toEqual({ id: 'g1', name: 'new' });
    expect(guardrails.update).toHaveBeenCalledWith('t1', 'g1', { name: 'new' });
    expect(await controller.remove(ctx, 'g1')).toEqual({ ok: true });
    expect(guardrails.remove).toHaveBeenCalledWith('t1', 'g1');
    expect(await controller.test(ctx, 'g1', { text: 'hi' })).toEqual({ ok: true });
    expect(checks.test).toHaveBeenCalledWith('t1', 'g1', { text: 'hi' });
  });

  it('finds no connection for an account without a tenant', async () => {
    const { controller, guardrails, checks } = setup();
    expect(() => controller.update(noTenant, 'g1', {})).toThrow(NotFoundException);
    await expect(controller.remove(noTenant, 'g1')).rejects.toThrow(NotFoundException);
    expect(() => controller.test(noTenant, 'g1', { text: 'hi' })).toThrow(NotFoundException);
    expect(guardrails.update).not.toHaveBeenCalled();
    expect(guardrails.remove).not.toHaveBeenCalled();
    expect(checks.test).not.toHaveBeenCalled();
  });
});
