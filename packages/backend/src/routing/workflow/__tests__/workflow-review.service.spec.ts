import { Logger } from '@nestjs/common';
import type { Repository } from 'typeorm';
import { WORKFLOW_REVIEW_MAX_CHARS, WORKFLOW_REVIEW_MAX_PENDING } from 'manifest-shared';
import { decrypt } from '../../../common/utils/crypto.util';
import { utcNow } from '../../../common/utils/postgres-sql';
import type { WorkflowReview } from '../../../entities/workflow-review.entity';
import {
  WORKFLOW_REVIEW_MAX_STORED_CHARS,
  WORKFLOW_REVIEWS_LIST_DEFAULT,
  WORKFLOW_REVIEWS_LIST_MAX,
  WorkflowReviewService,
  type HeldAnswer,
  type KeepReviewInput,
} from '../workflow-review.service';

const SECRET = 's'.repeat(32);
const JSON_ANSWER: HeldAnswer = {
  format: 'json',
  body: { choices: [{ index: 0, message: { role: 'assistant', content: 'Refund granted' } }] },
};
const chunk = (content: string) =>
  `data: ${JSON.stringify({ choices: [{ index: 0, delta: { content } }] })}\n\n`;
const STREAM_ANSWER: HeldAnswer = {
  format: 'stream',
  events: `${chunk('Refund ')}${chunk('granted')}data: [DONE]\n\n`,
};
const INPUT: KeepReviewInput = {
  id: 'review-1',
  tenantId: 'tenant-1',
  agentId: 'agent-1',
  requestId: 'req-1',
  nodeId: 'decision-1',
  apiMode: 'chat_completions',
  answer: JSON_ANSWER,
};
const SUMMARY = {
  id: 'review-1',
  agent_name: 'demo',
  request_id: 'req-1',
  node_id: 'decision-1',
  status: 'pending',
  chars: 14,
  created_at: utcNow,
  decided_at: null,
};
const ISO = (column: string) => `to_char(${column}, 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')`;

describe('WorkflowReviewService', () => {
  const env = { ...process.env };
  const insert = jest.fn();
  const chain = ['innerJoin', 'select', 'addSelect', 'where', 'andWhere', 'orderBy'] as const;
  const more = ['limit', 'offset', 'update', 'set'] as const;
  const ends = ['getRawMany', 'getRawOne', 'getCount', 'execute'] as const;
  const query = Object.fromEntries([...chain, ...more, ...ends].map((name) => [name, jest.fn()]));
  const createQueryBuilder = jest.fn();
  const service = new WorkflowReviewService({
    insert,
    createQueryBuilder,
  } as unknown as Repository<WorkflowReview>);
  let warn: jest.SpyInstance;

  beforeEach(() => {
    jest.resetAllMocks();
    process.env.MANIFEST_ENCRYPTION_KEY = SECRET;
    for (const name of [...chain, ...more]) query[name].mockReturnValue(query);
    createQueryBuilder.mockReturnValue(query);
    warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
  });
  afterEach(() => {
    process.env = { ...env };
    jest.restoreAllMocks();
  });

  describe('keep', () => {
    it('stores the answer encrypted, waiting, and it can be read back', async () => {
      await expect(service.keep(INPUT)).resolves.toBe(true);
      const [row] = insert.mock.calls[0];
      expect(row).toEqual({
        id: 'review-1',
        tenant_id: 'tenant-1',
        agent_id: 'agent-1',
        request_id: 'req-1',
        node_id: 'decision-1',
        status: 'pending',
        api_mode: 'chat_completions',
        answer_encrypted: expect.any(String),
        chars: 'Refund granted'.length,
        created_at: utcNow,
      });
      expect(row.answer_encrypted).not.toContain('Refund');
      expect(JSON.parse(decrypt(row.answer_encrypted, SECRET))).toEqual(JSON_ANSWER);

      query.getRawOne.mockResolvedValue({
        ...SUMMARY,
        answer_encrypted: row.answer_encrypted,
        api_mode: 'chat_completions',
      });
      expect((await service.get('tenant-1', 'review-1')).text).toBe('Refund granted');
    });

    it('keeps a stream as its events, and an answer without a request under a null id', async () => {
      await service.keep({ ...INPUT, requestId: undefined, answer: STREAM_ANSWER });
      const [row] = insert.mock.calls[0];
      expect(row.request_id).toBeNull();
      expect(row.chars).toBe('Refund granted'.length);
      expect(JSON.parse(decrypt(row.answer_encrypted, SECRET))).toEqual(STREAM_ANSWER);
    });

    it('looks for the last place of the queue of the tenant before it keeps another', async () => {
      await service.keep(INPUT);
      expect(createQueryBuilder).toHaveBeenCalledWith('review');
      expect(query.where).toHaveBeenCalledWith('review.tenant_id = :tenantId', {
        tenantId: 'tenant-1',
      });
      expect(query.andWhere).toHaveBeenCalledWith(`review.status = 'pending'`);
      expect(query.offset).toHaveBeenCalledWith(WORKFLOW_REVIEW_MAX_PENDING - 1);
      expect(query.limit).toHaveBeenCalledWith(1);
    });

    it('does not keep an answer whose text is too long', async () => {
      const content = 'x'.repeat(WORKFLOW_REVIEW_MAX_CHARS + 1);
      const answer: HeldAnswer = { format: 'json', body: { choices: [{ message: { content } }] } };
      await expect(service.keep({ ...INPUT, answer })).resolves.toBe(false);
      expect(insert).not.toHaveBeenCalled();
      expect(createQueryBuilder).not.toHaveBeenCalled();
      expect(warn).toHaveBeenCalledWith(
        'Held answer of agent=agent-1 is too long to keep for a review',
      );
    });

    it('does not keep an answer that weighs too much once stored, whatever its text', async () => {
      const body = {
        choices: [{ message: { content: 'short' } }],
        padding: 'x'.repeat(WORKFLOW_REVIEW_MAX_STORED_CHARS),
      };
      await expect(service.keep({ ...INPUT, answer: { format: 'json', body } })).resolves.toBe(
        false,
      );
      expect(insert).not.toHaveBeenCalled();
    });

    it('does not keep an answer when the account has as many waiting as it may', async () => {
      query.getRawOne.mockResolvedValue({ id: 'review-1000' });
      await expect(service.keep(INPUT)).resolves.toBe(false);
      expect(insert).not.toHaveBeenCalled();
      expect(warn).toHaveBeenCalledWith(
        'tenant=tenant-1 has 1000 answers waiting for a review: not keeping another',
      );
    });

    it('answers false, and never throws, when the write fails', async () => {
      insert.mockRejectedValue(new Error('connection lost'));
      await expect(service.keep(INPUT)).resolves.toBe(false);
      expect(warn).toHaveBeenCalledWith(
        'Failed to keep a held answer for agent=agent-1: Error: connection lost',
      );
    });
  });

  describe('list', () => {
    it('answers the newest reviews of the tenant with the key name, never the answer', async () => {
      query.getRawMany.mockResolvedValue([SUMMARY]);
      query.getCount.mockResolvedValue(3);
      expect(await service.list('tenant-1')).toEqual({ reviews: [SUMMARY], pending: 3 });
      expect(query.innerJoin).toHaveBeenCalledWith(
        expect.anything(),
        'agent',
        'agent.id = review.agent_id',
      );
      expect(query.select).toHaveBeenCalledWith('review.id', 'id');
      expect(query.addSelect.mock.calls).toEqual([
        ['agent.name', 'agent_name'],
        ['review.request_id', 'request_id'],
        ['review.node_id', 'node_id'],
        ['review.status', 'status'],
        ['review.chars', 'chars'],
        [ISO('review.created_at'), 'created_at'],
        [ISO('review.decided_at'), 'decided_at'],
      ]);
      expect(query.orderBy).toHaveBeenCalledWith('review.created_at', 'DESC');
      expect(query.limit).toHaveBeenCalledWith(WORKFLOW_REVIEWS_LIST_DEFAULT);
      // The list and the count of waiting answers: the tenant, and the waiting status.
      expect(query.where.mock.calls).toEqual([
        ['review.tenant_id = :tenantId', { tenantId: 'tenant-1' }],
        ['review.tenant_id = :tenantId', { tenantId: 'tenant-1' }],
      ]);
      expect(query.andWhere.mock.calls).toEqual([[`review.status = 'pending'`]]);
    });

    it('filters the list by status and key; the count of waiting answers by key only', async () => {
      query.getRawMany.mockResolvedValue([]);
      query.getCount.mockResolvedValue(0);
      await service.list('tenant-1', { status: 'approved', agentId: 'agent-1' });
      expect(query.andWhere.mock.calls).toEqual([
        ['review.status = :status', { status: 'approved' }],
        ['review.agent_id = :agentId', { agentId: 'agent-1' }],
        [`review.status = 'pending'`],
        ['review.agent_id = :agentId', { agentId: 'agent-1' }],
      ]);
    });

    it.each([
      ['no limit', undefined, WORKFLOW_REVIEWS_LIST_DEFAULT],
      ['a limit that is not a number', Number.NaN, WORKFLOW_REVIEWS_LIST_DEFAULT],
      ['a limit of zero', 0, WORKFLOW_REVIEWS_LIST_DEFAULT],
      ['a negative limit', -3, WORKFLOW_REVIEWS_LIST_DEFAULT],
      ['an infinite limit', Number.POSITIVE_INFINITY, WORKFLOW_REVIEWS_LIST_DEFAULT],
      ['a limit with decimals', 7.9, 7],
      ['the largest limit', WORKFLOW_REVIEWS_LIST_MAX, WORKFLOW_REVIEWS_LIST_MAX],
      ['a limit above the largest', 5000, WORKFLOW_REVIEWS_LIST_MAX],
    ])('with %s, reads %s → %s rows', async (_, limit, take) => {
      query.getRawMany.mockResolvedValue([]);
      query.getCount.mockResolvedValue(0);
      await service.list('tenant-1', { limit });
      expect(query.limit).toHaveBeenCalledWith(take);
    });
  });
});
