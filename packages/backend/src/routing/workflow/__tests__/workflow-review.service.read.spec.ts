import { ConflictException, Logger, NotFoundException } from '@nestjs/common';
import type { Repository } from 'typeorm';
import { encrypt } from '../../../common/utils/crypto.util';
import { utcNow } from '../../../common/utils/postgres-sql';
import type { WorkflowReview } from '../../../entities/workflow-review.entity';
import { WorkflowReviewService, type HeldAnswer } from '../workflow-review.service';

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
const SUMMARY = {
  id: 'review-1',
  agent_name: 'demo',
  request_id: 'req-1',
  node_id: 'decision-1',
  status: 'pending',
  chars: 14,
  created_at: '2026-12-30T10:00:00.000Z',
  decided_at: null,
};

describe('WorkflowReviewService: reading and deciding', () => {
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

  const sealed = (answer: unknown) => encrypt(JSON.stringify(answer), SECRET);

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

  describe('get', () => {
    const stored = (answer_encrypted: string | null) => ({
      ...SUMMARY,
      answer_encrypted,
      api_mode: 'chat_completions',
    });

    it('answers 404 for a review the tenant does not have', async () => {
      query.getRawOne.mockResolvedValue(undefined);
      await expect(service.get('tenant-1', 'nope')).rejects.toThrow(
        new NotFoundException('Review not found'),
      );
      expect(query.where).toHaveBeenCalledWith('review.tenant_id = :tenantId', {
        tenantId: 'tenant-1',
      });
      expect(query.andWhere).toHaveBeenCalledWith('review.id = :id', { id: 'nope' });
    });

    it.each([
      ['an answer in one piece', JSON_ANSWER],
      ['a streamed answer', STREAM_ANSWER],
    ])('answers the text of %s, without what is stored', async (_, answer) => {
      query.getRawOne.mockResolvedValue(stored(sealed(answer)));
      expect(await service.get('tenant-1', 'review-1')).toEqual({
        ...SUMMARY,
        text: 'Refund granted',
      });
    });

    it('answers a null text once the answer is deleted', async () => {
      query.getRawOne.mockResolvedValue(stored(null));
      expect((await service.get('tenant-1', 'review-1')).text).toBeNull();
      expect(warn).not.toHaveBeenCalled();
    });

    it('answers a null text, and says so, when the answer can no longer be read', async () => {
      query.getRawOne.mockResolvedValue(stored('not a ciphertext'));
      expect((await service.get('tenant-1', 'review-1')).text).toBeNull();
      expect(warn).toHaveBeenCalledWith('The answer of review=review-1 can no longer be read');
    });
  });

  describe('decide', () => {
    const decided = (status: string, answer: HeldAnswer | null) => ({
      ...SUMMARY,
      status,
      answer_encrypted: answer ? sealed(answer) : null,
      api_mode: 'chat_completions',
    });

    it('releases a waiting answer in one statement, and keeps it', async () => {
      query.execute.mockResolvedValue({ affected: 1 });
      query.getRawOne.mockResolvedValue(decided('approved', JSON_ANSWER));
      const review = await service.decide('tenant-1', 'review-1', 'approve', 'user-1');
      expect(review).toMatchObject({ status: 'approved', text: 'Refund granted' });
      expect(query.set).toHaveBeenCalledWith({
        status: 'approved',
        decided_at: utcNow,
        decided_by_user_id: 'user-1',
      });
      expect(query.where).toHaveBeenCalledWith('id = :id', { id: 'review-1' });
      expect(query.andWhere).toHaveBeenCalledWith('tenant_id = :tenantId', {
        tenantId: 'tenant-1',
      });
      expect(query.andWhere).toHaveBeenCalledWith(`status = 'pending'`);
    });

    it('deletes the answer it keeps back', async () => {
      query.execute.mockResolvedValue({ affected: 1 });
      query.getRawOne.mockResolvedValue(decided('rejected', null));
      const review = await service.decide('tenant-1', 'review-1', 'reject', null);
      expect(review).toMatchObject({ status: 'rejected', text: null });
      expect(query.set).toHaveBeenCalledWith({
        status: 'rejected',
        decided_at: utcNow,
        decided_by_user_id: null,
        answer_encrypted: null,
      });
    });

    it('answers 404 for a review the tenant does not have', async () => {
      query.execute.mockResolvedValue({ affected: 0 });
      query.getRawOne.mockResolvedValue(undefined);
      await expect(service.decide('tenant-1', 'nope', 'approve', 'user-1')).rejects.toThrow(
        NotFoundException,
      );
    });

    it.each([[0], [undefined]])(
      'answers 409 with the status when the answer was already decided (affected %s)',
      async (affected) => {
        query.execute.mockResolvedValue({ affected });
        query.getRawOne.mockResolvedValue(decided('approved', JSON_ANSWER));
        await expect(service.decide('tenant-1', 'review-1', 'reject', 'user-2')).rejects.toThrow(
          new ConflictException('This answer is no longer waiting: approved'),
        );
      },
    );
  });

  describe('forCaller', () => {
    const row = (status: string, answer: HeldAnswer | null, decided_at: string | null = null) => ({
      status,
      api_mode: 'chat_completions',
      answer_encrypted: answer ? sealed(answer) : null,
      created_at: SUMMARY.created_at,
      decided_at,
    });
    const base = (status: string, decided_at: string | null = null) => ({
      id: 'review-1',
      object: 'workflow.review',
      status,
      created_at: SUMMARY.created_at,
      decided_at,
    });

    it('answers null for a review that is not one of the key', async () => {
      query.getRawOne.mockResolvedValue(undefined);
      expect(await service.forCaller('agent-2', 'review-1')).toBeNull();
      expect(query.where).toHaveBeenCalledWith('review.id = :id', { id: 'review-1' });
      expect(query.andWhere).toHaveBeenCalledWith('review.agent_id = :agentId', {
        agentId: 'agent-2',
      });
    });

    it.each([
      ['pending', JSON_ANSWER],
      ['rejected', null],
      ['expired', null],
      // Even if a row kept its answer, only a released one is given.
      ['rejected', JSON_ANSWER],
    ])('gives the state of a %s review, never its answer', async (status, answer) => {
      query.getRawOne.mockResolvedValue(row(status, answer));
      expect(await service.forCaller('agent-1', 'review-1')).toEqual(base(status));
    });

    it('gives a released answer in one piece as its text and the response', async () => {
      const at = '2026-12-30T11:00:00.000Z';
      query.getRawOne.mockResolvedValue(row('approved', JSON_ANSWER, at));
      expect(await service.forCaller('agent-1', 'review-1')).toEqual({
        ...base('approved', at),
        text: 'Refund granted',
        response: JSON_ANSWER.format === 'json' ? JSON_ANSWER.body : null,
      });
    });

    it('gives a released stream as its text and its events', async () => {
      query.getRawOne.mockResolvedValue(row('approved', STREAM_ANSWER));
      expect(await service.forCaller('agent-1', 'review-1')).toEqual({
        ...base('approved'),
        text: 'Refund granted',
        events: STREAM_ANSWER.format === 'stream' ? STREAM_ANSWER.events : null,
      });
    });

    it('gives the state alone when a released answer can no longer be read', async () => {
      query.getRawOne.mockResolvedValue({ ...row('approved', null), answer_encrypted: 'broken' });
      expect(await service.forCaller('agent-1', 'review-1')).toEqual(base('approved'));
      expect(warn).toHaveBeenCalledWith('The answer of review=review-1 can no longer be read');
    });
  });
});
