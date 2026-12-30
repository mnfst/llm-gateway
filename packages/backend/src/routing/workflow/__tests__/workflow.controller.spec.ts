import { BadRequestException, HttpException, NotFoundException } from '@nestjs/common';
import { createDefaultWorkflow, createMaskingWorkflow } from 'manifest-shared';
import type { ServiceCallGate } from '../../../guardrails/service-call-gate';
import type { ResolveAgentService } from '../../routing-core/resolve-agent.service';
import type { WorkflowRuntimeService } from '../../proxy/workflow-runtime.service';
import { WorkflowController } from '../workflow.controller';
import type { WorkflowRunService } from '../workflow-run.service';
import type { WorkflowService } from '../workflow.service';

const ctx = { tenantId: 'tenant-1', userId: 'user-1' };
const agent = { id: 'agent-1', tenant_id: 'tenant-1', name: 'demo' };
const draft = createMaskingWorkflow();
const prepared = { ...createMaskingWorkflow(), start: 'prepared' };
const stored = createDefaultWorkflow();
const state = { saved: true, definition: stored, issues: [], updated_at: null };
/** What a key that never saved a workflow has: the one worked out from its routing. */
const workedOut = { saved: false, definition: stored, issues: [], updated_at: null };
const testResult = { outcome: 'model', preview: { sent: 'hi', restored: null } };

describe('WorkflowController', () => {
  const getState = jest.fn();
  const save = jest.fn();
  const reset = jest.fn();
  const prepare = jest.fn();
  const list = jest.fn();
  const findByRequest = jest.fn();
  const runTest = jest.fn();
  const resolve = jest.fn();
  const assertAllowed = jest.fn();
  const controller = new WorkflowController(
    { getState, save, reset, prepare } as unknown as WorkflowService,
    { list, findByRequest } as unknown as WorkflowRunService,
    { test: runTest } as unknown as WorkflowRuntimeService,
    { resolve } as unknown as ResolveAgentService,
    { assertAllowed } as unknown as ServiceCallGate,
  );
  const test = (body: unknown) => controller.test(ctx, 'demo', body);

  beforeEach(() => {
    jest.resetAllMocks();
    resolve.mockResolvedValue(agent);
    getState.mockResolvedValue(state);
    save.mockResolvedValue(state);
    reset.mockResolvedValue(workedOut);
    prepare.mockResolvedValue(prepared);
    runTest.mockResolvedValue(testResult);
  });

  describe('GET workflow', () => {
    it('answers the workflow of the key, found inside the tenant of the caller', async () => {
      expect(await controller.get(ctx, 'demo')).toBe(state);
      expect(resolve).toHaveBeenCalledWith('tenant-1', 'demo');
      expect(getState).toHaveBeenCalledWith('agent-1', 'tenant-1');
    });

    it('reads nothing for a key the tenant does not have', async () => {
      resolve.mockRejectedValue(new NotFoundException('Key "other" not found'));
      await expect(controller.get(ctx, 'other')).rejects.toThrow('Key "other" not found');
      expect(getState).not.toHaveBeenCalled();
    });
  });

  describe('PUT workflow', () => {
    it('saves the draft: there is no switch, a saved workflow runs', async () => {
      // An `enabled` a former client still sends is not read.
      const body = { definition: draft, enabled: false };
      expect(await controller.save(ctx, 'demo', body)).toBe(state);
      expect(resolve).toHaveBeenCalledWith('tenant-1', 'demo');
      expect(save).toHaveBeenCalledWith('agent-1', 'tenant-1', draft, undefined);
    });

    it.each([['2026-01-02T03:04:05.006Z'], [null]])(
      'passes the updated_at the caller loaded (%p), so a later save is not overwritten',
      async (loaded) => {
        await controller.save(ctx, 'demo', { definition: draft, updated_at: loaded });
        expect(save).toHaveBeenCalledWith('agent-1', 'tenant-1', draft, loaded);
      },
    );

    it.each([[1767323045006], [true], [{ at: 'now' }]])(
      'refuses updated_at=%p before it looks for the key',
      async (loaded) => {
        const failure = controller.save(ctx, 'demo', { definition: draft, updated_at: loaded });
        await expect(failure).rejects.toBeInstanceOf(BadRequestException);
        await expect(failure).rejects.toThrow(
          'updated_at must be the date the workflow was loaded with',
        );
        expect(resolve).not.toHaveBeenCalled();
        expect(save).not.toHaveBeenCalled();
      },
    );

    it.each([
      ['no body', undefined],
      ['null', null],
      ['a list', [{ definition: draft }]],
      ['a text', 'definition'],
      ['a number', 7],
    ])('answers 400 to a body that is %s, before it looks for the key', async (_, body) => {
      const failure = controller.save(ctx, 'demo', body);
      await expect(failure).rejects.toBeInstanceOf(BadRequestException);
      await expect(failure).rejects.toThrow('The request body must be a JSON object');
      expect(resolve).not.toHaveBeenCalled();
      expect(save).not.toHaveBeenCalled();
    });

    it('leaves a body without a workflow to the service, which refuses the draft', async () => {
      save.mockRejectedValue(new BadRequestException('A workflow must be an object'));
      await expect(controller.save(ctx, 'demo', {})).rejects.toThrow(
        'A workflow must be an object',
      );
      expect(save).toHaveBeenCalledWith('agent-1', 'tenant-1', undefined, undefined);
    });

    it('saves nothing for a key the tenant does not have', async () => {
      resolve.mockRejectedValue(new NotFoundException('Key "other" not found'));
      await expect(controller.save(ctx, 'other', { definition: draft })).rejects.toThrow(
        NotFoundException,
      );
      expect(save).not.toHaveBeenCalled();
    });
  });

  describe('DELETE workflow', () => {
    it('resets the workflow of the key, and answers the one worked out from its routing', async () => {
      expect(await controller.reset(ctx, 'demo')).toBe(workedOut);
      expect(resolve).toHaveBeenCalledWith('tenant-1', 'demo');
      expect(reset).toHaveBeenCalledWith('agent-1', 'tenant-1');
    });

    it('resets nothing for a key the tenant does not have', async () => {
      resolve.mockRejectedValue(new NotFoundException('Key "other" not found'));
      await expect(controller.reset(ctx, 'other')).rejects.toThrow(NotFoundException);
      expect(reset).not.toHaveBeenCalled();
    });
  });

  describe('POST workflow/test', () => {
    it('runs the draft sent with the test, once it is prepared for this key', async () => {
      const body = { definition: draft, message: '  mail jane@acme.com \n' };
      expect(await test(body)).toBe(testResult);
      expect(prepare).toHaveBeenCalledWith('agent-1', 'tenant-1', draft);
      expect(getState).not.toHaveBeenCalled();
      expect(runTest).toHaveBeenCalledWith(
        prepared,
        { agentId: 'agent-1', tenantId: 'tenant-1', tags: {} },
        'mail jane@acme.com',
        { metadata: {}, headers: {} },
      );
      expect(assertAllowed).toHaveBeenCalledWith(ctx);
    });

    it('runs the test with the tags of the key, which a condition can read', async () => {
      resolve.mockResolvedValue({ ...agent, tags: { team: 'legal' } });
      await test({ message: 'hi' });
      expect(runTest.mock.calls[0][1]).toEqual({
        agentId: 'agent-1',
        tenantId: 'tenant-1',
        tags: { team: 'legal' },
      });
    });

    // Good test: a test calls the services the account connected for real; an account that may
    // not route requests must not send text through the gateway this way.
    it('runs nothing for an account that may not route requests', async () => {
      assertAllowed.mockRejectedValue(new HttpException('Subscription required', 402));
      await expect(test({ definition: draft, message: 'hi' })).rejects.toThrow(
        'Subscription required',
      );
      expect(resolve).not.toHaveBeenCalled();
      expect(prepare).not.toHaveBeenCalled();
      expect(runTest).not.toHaveBeenCalled();
    });

    it.each([[undefined], [null]])(
      'runs the saved workflow when the draft is %s',
      async (definition) => {
        await test({ definition, message: 'hi' });
        expect(getState).toHaveBeenCalledWith('agent-1', 'tenant-1');
        expect(prepare).not.toHaveBeenCalled();
        expect(runTest.mock.calls[0][0]).toBe(stored);
      },
    );

    it('runs the workflow worked out from the routing of a key that never saved one', async () => {
      const definition = { ...createDefaultWorkflow(), start: 'worked-out' };
      getState.mockResolvedValue({ ...workedOut, definition });
      await test({ message: 'hi' });
      expect(runTest.mock.calls[0][0]).toBe(definition);
    });

    // Good test: the proxy stops every request of a key whose saved steps cannot be read.
    // A test must say so, not run the default workflow the state carries in their place.
    it('refuses a test without a draft on a key whose saved workflow cannot be read', async () => {
      getState.mockResolvedValue({ ...state, problem: 'Its saved steps can no longer be read.' });
      const failure = test({ message: 'hi' });
      await expect(failure).rejects.toBeInstanceOf(BadRequestException);
      await expect(failure).rejects.toThrow('Its saved steps can no longer be read.');
      expect(runTest).not.toHaveBeenCalled();
    });

    it('does not run a draft the service refuses', async () => {
      prepare.mockRejectedValue(new BadRequestException('Guardrail: no longer connected'));
      await expect(test({ definition: draft, message: 'hi' })).rejects.toThrow(
        'Guardrail: no longer connected',
      );
      expect(runTest).not.toHaveBeenCalled();
    });

    it('passes the text entries of metadata and headers, and drops everything else', async () => {
      await test({
        message: 'hi',
        metadata: { private: 'true', count: 3, nested: { a: 'b' }, none: null },
        headers: { 'x-team': 'legal', 'x-list': ['a', 'b'] },
      });
      expect(runTest.mock.calls[0][3]).toEqual({
        metadata: { private: 'true' },
        headers: { 'x-team': 'legal' },
      });
    });

    it.each([
      ['a list', ['private']],
      ['a text', 'private=true'],
      ['a number', 7],
    ])('ignores metadata and headers sent as %s', async (_, value) => {
      await test({ message: 'hi', metadata: value, headers: value });
      expect(runTest.mock.calls[0][3]).toEqual({ metadata: {}, headers: {} });
    });

    it.each([
      ['no body', undefined],
      ['a list', [{ message: 'hi' }]],
      ['a text', 'hi'],
    ])('answers 400 to a body that is %s, before it looks for the key', async (_, body) => {
      const failure = test(body);
      await expect(failure).rejects.toBeInstanceOf(BadRequestException);
      await expect(failure).rejects.toThrow('The request body must be a JSON object');
      expect(resolve).not.toHaveBeenCalled();
      expect(runTest).not.toHaveBeenCalled();
    });

    it.each([
      ['no message', {}],
      ['an empty message', { message: '' }],
      ['a message of spaces', { message: ' \n\t ' }],
      ['a message that is not text', { message: 42 }],
    ])('refuses %s before it looks for the key', async (_, body) => {
      const failure = test(body);
      await expect(failure).rejects.toBeInstanceOf(BadRequestException);
      await expect(failure).rejects.toThrow('Enter a message to test the workflow with');
      expect(resolve).not.toHaveBeenCalled();
      expect(runTest).not.toHaveBeenCalled();
    });

    it('accepts a message of 8000 characters, and refuses one more', async () => {
      await test({ message: `${'a'.repeat(8000)}  ` });
      expect(runTest.mock.calls[0][2]).toHaveLength(8000);

      const failure = test({ message: 'a'.repeat(8001) });
      await expect(failure).rejects.toBeInstanceOf(BadRequestException);
      await expect(failure).rejects.toThrow('A test message holds at most 8000 characters');
      expect(runTest).toHaveBeenCalledTimes(1);
      expect(resolve).toHaveBeenCalledTimes(1);
    });
  });
});
