import { HttpException } from '@nestjs/common';
import type { WorkflowReviewService } from '../../workflow/workflow-review.service';
import { WorkflowReviewCallerController } from '../workflow-review-caller.controller';

type CallerRequest = Parameters<WorkflowReviewCallerController['get']>[0];

const request = { ingestionContext: { agentId: 'agent-1' } } as unknown as CallerRequest;
const released = {
  id: 'review-1',
  object: 'workflow.review',
  status: 'approved',
  created_at: '2026-12-30T10:00:00.000Z',
  decided_at: '2026-12-30T11:00:00.000Z',
  text: 'Refund granted',
  response: { choices: [{ message: { content: 'Refund granted' } }] },
};

describe('WorkflowReviewCallerController', () => {
  const forCaller = jest.fn();
  const controller = new WorkflowReviewCallerController({
    forCaller,
  } as unknown as WorkflowReviewService);

  beforeEach(() => jest.resetAllMocks());

  it('answers what became of an answer held for the calling key', async () => {
    forCaller.mockResolvedValue(released);
    await expect(controller.get(request, 'review-1')).resolves.toBe(released);
    expect(forCaller).toHaveBeenCalledWith('agent-1', 'review-1');
  });

  it('answers 404 in the format of the API when the key has no such review', async () => {
    forCaller.mockResolvedValue(null);
    const failure = await controller.get(request, 'review-9').catch((error: unknown) => error);
    expect(failure).toBeInstanceOf(HttpException);
    expect((failure as HttpException).getStatus()).toBe(404);
    expect((failure as HttpException).getResponse()).toEqual({
      error: {
        message: "No answer of this key is held under 'review-9'",
        type: 'invalid_request_error',
        code: 'review_not_found',
      },
    });
  });
});
