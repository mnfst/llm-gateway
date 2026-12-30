import { Injectable, Logger } from '@nestjs/common';
import { Cron, CronExpression } from '@nestjs/schedule';
import { DataSource, EntityManager } from 'typeorm';
import { SQL_UTC_NOW } from '../../common/utils/postgres-sql';

/** How long the run of a request is kept. */
export const WORKFLOW_RUN_RETENTION_DAYS = 30;
/** Rows deleted per transaction, so one pass never holds a lock for long. */
export const WORKFLOW_RUN_RETENTION_BATCH = 2_000;
/** A pass stops after this long; the next one carries on an hour later. */
export const WORKFLOW_RUN_RETENTION_BUDGET_MS = 20_000;

// Next to the migration (4011985), recording-retention (4011986) and
// re-encryption (4011987) locks, so the jobs never wait on each other.
export const WORKFLOW_RUN_RETENTION_LOCK_KEY = 4011988;

const TRY_LOCK_SQL = `SELECT pg_try_advisory_xact_lock($1::bigint) AS acquired`;

// A range scan on IDX_workflow_runs_created_at (migration 1804400000000).
const DELETE_EXPIRED_SQL = `
  DELETE FROM "workflow_runs"
  WHERE "id" IN (
    SELECT "id" FROM "workflow_runs"
    WHERE "created_at" < ${SQL_UTC_NOW} - ($1 * INTERVAL '1 day')
    ORDER BY "created_at" ASC
    LIMIT $2
  )
`;

/**
 * Deletes the workflow runs older than `WORKFLOW_RUN_RETENTION_DAYS`, on
 * Manifest Cloud and on self-hosted installs alike. Recording a run only
 * inserts a row; this job is what keeps the table bounded.
 *
 * Each batch is its own short transaction and takes the advisory lock for that
 * transaction only, so one replica deletes at a time and the lock also holds
 * behind a pooler that shares connections between transactions.
 */
@Injectable()
export class WorkflowRunRetentionService {
  private readonly logger = new Logger(WorkflowRunRetentionService.name);

  constructor(private readonly dataSource: DataSource) {}

  @Cron(CronExpression.EVERY_HOUR, { name: 'workflow-run-retention', waitForCompletion: true })
  async deleteExpiredRuns(): Promise<number> {
    const startedAt = Date.now();
    let deleted = 0;
    try {
      do {
        const batch = await this.deleteBatch();
        // Another replica is deleting: leave the rest to it.
        if (batch === null) break;
        deleted += batch;
        if (batch < WORKFLOW_RUN_RETENTION_BATCH) break;
      } while (Date.now() - startedAt < WORKFLOW_RUN_RETENTION_BUDGET_MS);
    } catch (error) {
      this.logger.error(
        `Workflow run retention failed after ${deleted} run(s): ${
          error instanceof Error ? error.message : String(error)
        }`,
      );
    }
    if (deleted > 0) {
      this.logger.log(
        `Deleted ${deleted} workflow run(s) older than ${WORKFLOW_RUN_RETENTION_DAYS} days`,
      );
    }
    return deleted;
  }

  /** The number of runs one batch deleted; null when another replica holds the lock. */
  private deleteBatch(): Promise<number | null> {
    return this.dataSource.transaction(async (manager: EntityManager) => {
      await manager.query(`SET LOCAL lock_timeout = '250ms'`);
      await manager.query(`SET LOCAL statement_timeout = '10s'`);
      const lockRows = (await manager.query(TRY_LOCK_SQL, [
        WORKFLOW_RUN_RETENTION_LOCK_KEY,
      ])) as Array<{ acquired?: boolean }>;
      if (lockRows[0]?.acquired !== true) return null;
      const [, affected] = (await manager.query(DELETE_EXPIRED_SQL, [
        WORKFLOW_RUN_RETENTION_DAYS,
        WORKFLOW_RUN_RETENTION_BATCH,
      ])) as [unknown[], number];
      return affected;
    });
  }
}
