import { Logger } from '@nestjs/common';
import type { DataSource } from 'typeorm';
import { WORKFLOW_REVIEW_PENDING_DAYS, WORKFLOW_REVIEW_RETENTION_DAYS } from 'manifest-shared';
import {
  WORKFLOW_REVIEW_RETENTION_BATCH,
  WORKFLOW_REVIEW_RETENTION_BUDGET_MS,
  WORKFLOW_REVIEW_RETENTION_LOCK_KEY,
  WorkflowReviewRetentionService,
} from '../workflow-review-retention.service';

const BATCH = WORKFLOW_REVIEW_RETENTION_BATCH;
const EXPIRE = 'UPDATE "workflow_reviews"';
const DELETE = 'DELETE FROM "workflow_reviews"';

describe('WorkflowReviewRetentionService', () => {
  const query = jest.fn();
  const transaction = jest.fn();
  const service = new WorkflowReviewRetentionService({ transaction } as unknown as DataSource);
  let log: jest.SpyInstance;
  let error: jest.SpyInstance;
  /** What each batch changes, in order; `null`: another replica holds the lock. */
  let batches: (number | null | Error)[];

  beforeEach(() => {
    jest.resetAllMocks();
    batches = [0, 0];
    log = jest.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined);
    error = jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
    transaction.mockImplementation(async (work: (manager: unknown) => unknown) => {
      const batch = batches.shift();
      query.mockImplementation(async (sql: string) => {
        if (sql.includes('pg_try_advisory_xact_lock')) return [{ acquired: batch !== null }];
        if (!sql.includes(EXPIRE) && !sql.includes(DELETE)) return [];
        if (batch instanceof Error) throw batch;
        return [[], batch];
      });
      return work({ query });
    });
  });
  afterEach(() => jest.restoreAllMocks());

  const statements = (start: string) =>
    query.mock.calls
      .filter(([sql]) => String(sql).includes(start))
      .map(([sql, params]) => [String(sql).replace(/\s+/g, ' ').trim(), params]);

  it('expires the answers that waited too long, then deletes the old reviews', async () => {
    batches = [BATCH, 12, BATCH, BATCH, 3];
    await expect(service.run()).resolves.toEqual({ expired: BATCH + 12, deleted: 2 * BATCH + 3 });
    expect(transaction).toHaveBeenCalledTimes(5);

    expect(statements(EXPIRE)).toHaveLength(2);
    expect(statements(EXPIRE)[0]).toEqual([
      `UPDATE "workflow_reviews" SET "status" = 'expired', "answer_encrypted" = NULL ` +
        `WHERE "id" IN ( SELECT "id" FROM "workflow_reviews" WHERE "status" = 'pending' ` +
        `AND "created_at" < (NOW() AT TIME ZONE 'UTC') - ($1 * INTERVAL '1 day') ` +
        `ORDER BY "created_at" ASC LIMIT $2 )`,
      [WORKFLOW_REVIEW_PENDING_DAYS, BATCH],
    ]);
    expect(statements(DELETE)).toHaveLength(3);
    expect(statements(DELETE)[0]).toEqual([
      `DELETE FROM "workflow_reviews" WHERE "id" IN ( SELECT "id" FROM "workflow_reviews" ` +
        `WHERE "created_at" < (NOW() AT TIME ZONE 'UTC') - ($1 * INTERVAL '1 day') ` +
        `ORDER BY "created_at" ASC LIMIT $2 )`,
      [WORKFLOW_REVIEW_RETENTION_DAYS, BATCH],
    ]);
    expect(log).toHaveBeenCalledWith(
      `Workflow reviews: ${BATCH + 12} answer(s) expired, ${2 * BATCH + 3} review(s) deleted`,
    );
  });

  it('gives a person 7 days, and keeps a review 30', () => {
    expect(WORKFLOW_REVIEW_PENDING_DAYS).toBe(7);
    expect(WORKFLOW_REVIEW_RETENTION_DAYS).toBe(30);
  });

  it('takes the lock for the transaction of each batch, with short timeouts', async () => {
    await service.run();
    expect(query.mock.calls.slice(0, 3)).toEqual([
      [`SET LOCAL lock_timeout = '250ms'`],
      [`SET LOCAL statement_timeout = '10s'`],
      [
        'SELECT pg_try_advisory_xact_lock($1::bigint) AS acquired',
        [WORKFLOW_REVIEW_RETENTION_LOCK_KEY],
      ],
    ]);
  });

  it('says nothing when no review is old enough', async () => {
    await expect(service.run()).resolves.toEqual({ expired: 0, deleted: 0 });
    expect(transaction).toHaveBeenCalledTimes(2);
    expect(log).not.toHaveBeenCalled();
    expect(error).not.toHaveBeenCalled();
  });

  it.each([
    ['only answers expired', [4, 0], { expired: 4, deleted: 0 }],
    ['only reviews were deleted', [0, 6], { expired: 0, deleted: 6 }],
  ])('says what it did when %s', async (_, sequence, done) => {
    batches = [...sequence];
    await expect(service.run()).resolves.toEqual(done);
    expect(log).toHaveBeenCalledWith(
      `Workflow reviews: ${done.expired} answer(s) expired, ${done.deleted} review(s) deleted`,
    );
  });

  it('changes nothing while another replica holds the lock', async () => {
    batches = [null, null];
    await expect(service.run()).resolves.toEqual({ expired: 0, deleted: 0 });
    expect(transaction).toHaveBeenCalledTimes(2);
    expect(statements(EXPIRE)).toHaveLength(0);
    expect(statements(DELETE)).toHaveLength(0);
  });

  it('stops a statement when another replica takes the lock after a first batch', async () => {
    batches = [BATCH, null, 0];
    await expect(service.run()).resolves.toEqual({ expired: BATCH, deleted: 0 });
    expect(statements(EXPIRE)).toHaveLength(1);
    expect(transaction).toHaveBeenCalledTimes(3);
  });

  it('reads a lock query without a row as a lock it did not get', async () => {
    transaction.mockImplementation(async (work: (manager: unknown) => unknown) =>
      work({ query: jest.fn().mockResolvedValue([]) }),
    );
    await expect(service.run()).resolves.toEqual({ expired: 0, deleted: 0 });
  });

  it('stops a pass that used its time: the next one carries on', async () => {
    batches = Array.from({ length: 10 }, () => BATCH);
    jest
      .spyOn(Date, 'now')
      .mockReturnValueOnce(0)
      .mockReturnValueOnce(0)
      .mockReturnValueOnce(WORKFLOW_REVIEW_RETENTION_BUDGET_MS - 1)
      .mockReturnValue(WORKFLOW_REVIEW_RETENTION_BUDGET_MS);
    await expect(service.run()).resolves.toEqual({ expired: 2 * BATCH, deleted: 0 });
    expect(transaction).toHaveBeenCalledTimes(2);
    expect(statements(DELETE)).toHaveLength(0);
  });

  it.each([
    ['an error', new Error('deadlock detected'), 'deadlock detected'],
    ['something that is not an error', 'gone' as unknown as Error, 'gone'],
  ])('never throws on %s: it logs, and stops the pass', async (_, failure, message) => {
    transaction.mockImplementationOnce(async () => {
      throw failure;
    });
    await expect(service.run()).resolves.toEqual({ expired: 0, deleted: 0 });
    expect(error).toHaveBeenCalledWith(`Workflow review retention failed: ${message}`);
    expect(transaction).toHaveBeenCalledTimes(1);
    expect(log).not.toHaveBeenCalled();
  });

  it('reports the answers it expired when the deletion fails after them', async () => {
    batches = [5, new Error('statement timeout')];
    await expect(service.run()).resolves.toEqual({ expired: 5, deleted: 0 });
    expect(error).toHaveBeenCalledWith('Workflow review retention failed: statement timeout');
    expect(log).toHaveBeenCalledWith('Workflow reviews: 5 answer(s) expired, 0 review(s) deleted');
  });
});
