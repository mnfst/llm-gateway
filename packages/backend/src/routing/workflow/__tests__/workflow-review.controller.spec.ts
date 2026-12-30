import { BadRequestException, NotFoundException } from '@nestjs/common';
import type { ResolveAgentService } from '../../routing-core/resolve-agent.service';
import { WorkflowReviewController } from '../workflow-review.controller';
import type { WorkflowReviewService } from '../workflow-review.service';

const ctx = { tenantId: 'tenant-1', userId: 'user-1' };
const noTenant = { tenantId: null, userId: 'user-1' } as unknown as typeof ctx;
const review = {
  id: 'review-1',
  agent_name: 'demo',
  request_id: 'req-1',
  node_id: 'decision-1',
  status: 'pending',
  chars: 14,
  created_at: '2026-12-30T10:00:00.000Z',
  decided_at: null,
  text: 'Refund granted',
};
const listed = { reviews: [review], pending: 1 };

describe('WorkflowReviewController', () => {
  const list = jest.fn();
  const get = jest.fn();
  const decide = jest.fn();
  const resolve = jest.fn();
  const controller = new WorkflowReviewController(
    { list, get, decide } as unknown as WorkflowReviewService,
    { resolve } as unknown as ResolveAgentService,
  );

  beforeEach(() => {
    jest.resetAllMocks();
    list.mockResolvedValue(listed);
    get.mockResolvedValue(review);
    decide.mockResolvedValue({ ...review, status: 'approved' });
    resolve.mockResolvedValue({ id: 'agent-1', name: 'demo' });
  });

  describe('list', () => {
    it('lists the reviews of the tenant, without a filter by default', async () => {
      await expect(controller.list(ctx)).resolves.toBe(listed);
      expect(list).toHaveBeenCalledWith('tenant-1', {
        status: undefined,
        agentId: undefined,
        limit: undefined,
      });
      expect(resolve).not.toHaveBeenCalled();
    });

    it('answers an empty list, without a query, to an account that has no key yet', async () => {
      await expect(controller.list(noTenant, 'pending', 'demo', '5')).resolves.toEqual({
        reviews: [],
        pending: 0,
      });
      expect(list).not.toHaveBeenCalled();
      expect(resolve).not.toHaveBeenCalled();
    });

    it.each(['pending', 'approved', 'rejected', 'expired'])(
      'filters by the status %s',
      async (status) => {
        await controller.list(ctx, status);
        expect(list).toHaveBeenCalledWith('tenant-1', expect.objectContaining({ status }));
      },
    );

    it('reads an empty status as no filter', async () => {
      await controller.list(ctx, '');
      expect(list).toHaveBeenCalledWith('tenant-1', expect.objectContaining({ status: undefined }));
    });

    it('refuses a status that does not exist, and names the ones that do', async () => {
      await expect(controller.list(ctx, 'held')).rejects.toThrow(
        new BadRequestException('status must be one of: pending, approved, rejected, expired'),
      );
      expect(list).not.toHaveBeenCalled();
    });

    it('filters by a key of the tenant, resolved by its name', async () => {
      await controller.list(ctx, undefined, 'demo');
      expect(resolve).toHaveBeenCalledWith('tenant-1', 'demo');
      expect(list).toHaveBeenCalledWith(
        'tenant-1',
        expect.objectContaining({ agentId: 'agent-1' }),
      );
    });

    it('lets the 404 of a key the tenant does not have through', async () => {
      resolve.mockRejectedValue(new NotFoundException('Agent not found'));
      await expect(controller.list(ctx, undefined, 'other')).rejects.toThrow(NotFoundException);
      expect(list).not.toHaveBeenCalled();
    });

    it('hands the limit over as a number, for the service to bound', async () => {
      await controller.list(ctx, undefined, undefined, '25');
      expect(list).toHaveBeenCalledWith('tenant-1', expect.objectContaining({ limit: 25 }));
      await controller.list(ctx, undefined, undefined, 'many');
      expect(list.mock.calls[1][1].limit).toBeNaN();
    });
  });

  describe('get', () => {
    it('reads one review of the tenant', async () => {
      await expect(controller.get(ctx, 'review-1')).resolves.toBe(review);
      expect(get).toHaveBeenCalledWith('tenant-1', 'review-1');
    });

    it('answers 404 to an account that has no key yet', () => {
      expect(() => controller.get(noTenant, 'review-1')).toThrow(
        new NotFoundException('Review not found'),
      );
      expect(get).not.toHaveBeenCalled();
    });
  });

  describe('decide', () => {
    it.each(['approve', 'reject'] as const)(
      'hands the decision %s over with who took it',
      async (decision) => {
        await expect(controller.decide(ctx, 'review-1', { decision })).resolves.toMatchObject({
          status: 'approved',
        });
        expect(decide).toHaveBeenCalledWith('tenant-1', 'review-1', decision, 'user-1');
      },
    );

    it.each([
      ['no body', undefined],
      ['a body that is not an object', 'approve'],
      ['a body without a decision', {}],
      ['a decision that does not exist', { decision: 'release' }],
      ['a decision that is not a string', { decision: true }],
    ])('refuses %s', (_, body) => {
      expect(() => controller.decide(ctx, 'review-1', body)).toThrow(
        new BadRequestException('decision must be one of: approve, reject'),
      );
      expect(decide).not.toHaveBeenCalled();
    });

    it('answers 404 to an account that has no key yet', () => {
      expect(() => controller.decide(noTenant, 'review-1', { decision: 'approve' })).toThrow(
        NotFoundException,
      );
      expect(decide).not.toHaveBeenCalled();
    });
  });
});
