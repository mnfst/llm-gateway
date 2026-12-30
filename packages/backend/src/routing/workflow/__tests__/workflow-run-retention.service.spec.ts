import { Logger } from '@nestjs/common';
import type { DataSource } from 'typeorm';
import {
  WORKFLOW_RUN_RETENTION_BATCH,
  WORKFLOW_RUN_RETENTION_BUDGET_MS,
  WORKFLOW_RUN_RETENTION_DAYS,
  WORKFLOW_RUN_RETENTION_LOCK_KEY,
  WorkflowRunRetentionService,
} from '../workflow-run-retention.service';

describe('WorkflowRunRetentionService', () => {
  const query = jest.fn();
  const transaction = jest.fn();
  const service = new WorkflowRunRetentionService({ transaction } as unknown as DataSource);
  let log: jest.SpyInstance;
  let error: jest.SpyInstance;
  /** What each batch deletes, in order; `null`: another replica holds the lock. */
  let batches: (number | null | Error)[];

  beforeEach(() => {
    jest.resetAllMocks();
    batches = [0];
    log = jest.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined);
    error = jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
    transaction.mockImplementation(async (work: (manager: unknown) => unknown) => {
      const batch = batches.shift();
      query.mockImplementation(async (sql: string) => {
        if (sql.includes('pg_try_advisory_xact_lock')) return [{ acquired: batch !== null }];
        if (!sql.includes('DELETE FROM "workflow_runs"')) return [];
        if (batch instanceof Error) throw batch;
        return [[], batch];
      });
      return work({ query });
    });
  });
  afterEach(() => jest.restoreAllMocks());

  const deletes = () => query.mock.calls.filter(([sql]) => String(sql).includes('DELETE FROM'));

  it('keeps the runs 30 days', () => {
    expect(WORKFLOW_RUN_RETENTION_DAYS).toBe(30);
  });

  it('deletes the runs older than the retention, oldest first, one batch per transaction', async () => {
    batches = [WORKFLOW_RUN_RETENTION_BATCH, WORKFLOW_RUN_RETENTION_BATCH, 12];
    await expect(service.deleteExpiredRuns()).resolves.toBe(2 * WORKFLOW_RUN_RETENTION_BATCH + 12);

    expect(transaction).toHaveBeenCalledTimes(3);
    expect(deletes()).toHaveLength(3);
    const [sql, params] = deletes()[0];
    // The column is compared as it is, so the index on created_at serves the scan.
    expect(sql.replace(/\s+/g, ' ')).toContain(
      `WHERE "created_at" < (NOW() AT TIME ZONE 'UTC') - ($1 * INTERVAL '1 day') ORDER BY "created_at" ASC LIMIT $2`,
    );
    expect(params).toEqual([WORKFLOW_RUN_RETENTION_DAYS, WORKFLOW_RUN_RETENTION_BATCH]);
    expect(log).toHaveBeenCalledWith(
      `Deleted ${2 * WORKFLOW_RUN_RETENTION_BATCH + 12} workflow run(s) older than 30 days`,
    );
  });

  it('takes the lock for the transaction of each batch, with short timeouts', async () => {
    await service.deleteExpiredRuns();
    expect(query.mock.calls.slice(0, 3)).toEqual([
      [`SET LOCAL lock_timeout = '250ms'`],
      [`SET LOCAL statement_timeout = '10s'`],
      [
        'SELECT pg_try_advisory_xact_lock($1::bigint) AS acquired',
        [WORKFLOW_RUN_RETENTION_LOCK_KEY],
      ],
    ]);
  });

  it('says nothing when no run is old enough', async () => {
    await expect(service.deleteExpiredRuns()).resolves.toBe(0);
    expect(transaction).toHaveBeenCalledTimes(1);
    expect(log).not.toHaveBeenCalled();
    expect(error).not.toHaveBeenCalled();
  });

  it.each([
    ['holds the lock', [null]],
    ['takes the lock after a first batch', [WORKFLOW_RUN_RETENTION_BATCH, null]],
  ])('deletes nothing more while another replica %s', async (_, sequence) => {
    batches = [...sequence];
    const deleted = await service.deleteExpiredRuns();
    expect(deleted).toBe(sequence[0] ?? 0);
    expect(deletes()).toHaveLength(sequence.length - 1);
    expect(transaction).toHaveBeenCalledTimes(sequence.length);
  });

  it('reads a lock query without a row as a lock it did not get', async () => {
    transaction.mockImplementation(async (work: (manager: unknown) => unknown) =>
      work({ query: jest.fn().mockResolvedValue([]) }),
    );
    await expect(service.deleteExpiredRuns()).resolves.toBe(0);
  });

  it('stops a pass that used its time: the next one carries on', async () => {
    batches = Array.from({ length: 10 }, () => WORKFLOW_RUN_RETENTION_BATCH);
    const now = jest.spyOn(Date, 'now');
    now
      .mockReturnValueOnce(0)
      .mockReturnValueOnce(WORKFLOW_RUN_RETENTION_BUDGET_MS - 1)
      .mockReturnValue(WORKFLOW_RUN_RETENTION_BUDGET_MS);
    await expect(service.deleteExpiredRuns()).resolves.toBe(2 * WORKFLOW_RUN_RETENTION_BATCH);
    expect(transaction).toHaveBeenCalledTimes(2);
  });

  it.each([
    ['an error', new Error('deadlock detected'), 'deadlock detected'],
    ['something that is not an error', 'gone' as unknown as Error, 'gone'],
  ])('never throws on %s: it logs, and reports what it deleted', async (_, failure, message) => {
    batches = [WORKFLOW_RUN_RETENTION_BATCH];
    transaction.mockImplementationOnce(async () => WORKFLOW_RUN_RETENTION_BATCH);
    transaction.mockImplementationOnce(async () => {
      throw failure;
    });
    await expect(service.deleteExpiredRuns()).resolves.toBe(WORKFLOW_RUN_RETENTION_BATCH);
    expect(error).toHaveBeenCalledWith(
      `Workflow run retention failed after ${WORKFLOW_RUN_RETENTION_BATCH} run(s): ${message}`,
    );
    expect(log).toHaveBeenCalledTimes(1);
  });
});
