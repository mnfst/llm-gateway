import { BadRequestException, HttpException, NotFoundException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Test } from '@nestjs/testing';
import { getRepositoryToken } from '@nestjs/typeorm';
import { PlanService } from '../../billing/plan.service';
import { AgentWorkflow } from '../../entities/agent-workflow.entity';
import { GuardrailConnection } from '../../entities/guardrail-connection.entity';
import { RoutingCacheService } from '../../routing/routing-core/routing-cache.service';
import { DecisionService } from '../decisions/decision.service';
import { GuardrailCheckService } from '../guardrail-check.service';
import { GuardrailConnectionStore } from '../guardrail-connection-store';
import { GuardrailsController } from '../guardrails.controller';
import { GuardrailsService } from '../guardrails.service';
import { ServiceCallGate } from '../service-call-gate';

describe('GuardrailsController', () => {
  function setup() {
    const guardrails = {
      list: jest.fn().mockResolvedValue([{ id: 'g1' }]),
      create: jest.fn().mockResolvedValue({ id: 'g1' }),
      update: jest.fn().mockResolvedValue({ id: 'g1', name: 'new' }),
      remove: jest.fn().mockResolvedValue(undefined),
    };
    const checks = { test: jest.fn().mockResolvedValue({ ok: true }) };
    const gate = { assertAllowed: jest.fn().mockResolvedValue(undefined) };
    const controller = new GuardrailsController(
      guardrails as never,
      checks as never,
      gate as never,
    );
    return { controller, guardrails, checks, gate };
  }
  const ctx = { tenantId: 't1', userId: 'u1' };
  const noTenant = { tenantId: null, userId: 'u1' };

  it('is wired with its services, their repositories and the routing cache', async () => {
    const routingCache = { addTenantInvalidationListener: jest.fn(), invalidateTenant: jest.fn() };
    const moduleRef = await Test.createTestingModule({
      controllers: [GuardrailsController],
      providers: [
        GuardrailsService,
        GuardrailCheckService,
        DecisionService,
        GuardrailConnectionStore,
        ServiceCallGate,
        { provide: PlanService, useValue: { assertWithinRequestLimit: jest.fn() } },
        { provide: ConfigService, useValue: { get: jest.fn() } },
        { provide: RoutingCacheService, useValue: routingCache },
        { provide: getRepositoryToken(GuardrailConnection), useValue: {} },
        { provide: getRepositoryToken(AgentWorkflow), useValue: {} },
      ],
    }).compile();
    expect(moduleRef.get(GuardrailsController)).toBeInstanceOf(GuardrailsController);
    expect(await moduleRef.get(GuardrailsController).list(noTenant)).toEqual([]);
    // The store drops what it kept of a tenant whenever its connections are written.
    expect(routingCache.addTenantInvalidationListener).toHaveBeenCalledTimes(1);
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

  it('asks whether the account may route requests before a test calls a service', async () => {
    const { controller, checks, gate } = setup();
    await controller.test(ctx, 'g1', { text: 'hi' });
    expect(gate.assertAllowed).toHaveBeenCalledWith(ctx);
    expect(gate.assertAllowed.mock.invocationCallOrder[0]).toBeLessThan(
      checks.test.mock.invocationCallOrder[0],
    );
  });

  it('runs no test for an account that may not route requests', async () => {
    const { controller, checks, gate } = setup();
    const refusal = new HttpException('Subscription required', 402);
    gate.assertAllowed.mockRejectedValue(refusal);
    await expect(controller.test(ctx, 'g1', { text: 'hi' })).rejects.toBe(refusal);
    expect(checks.test).not.toHaveBeenCalled();
  });

  it('finds no connection for an account without a tenant', async () => {
    const { controller, guardrails, checks, gate } = setup();
    expect(() => controller.update(noTenant, 'g1', {})).toThrow(NotFoundException);
    await expect(controller.remove(noTenant, 'g1')).rejects.toThrow(NotFoundException);
    await expect(controller.test(noTenant, 'g1', { text: 'hi' })).rejects.toThrow(
      NotFoundException,
    );
    expect(guardrails.update).not.toHaveBeenCalled();
    expect(guardrails.remove).not.toHaveBeenCalled();
    expect(gate.assertAllowed).not.toHaveBeenCalled();
    expect(checks.test).not.toHaveBeenCalled();
  });
});
