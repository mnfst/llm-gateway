import { Injectable, Logger } from '@nestjs/common';
import { Cron, CronExpression } from '@nestjs/schedule';
import { DataSource, EntityManager } from 'typeorm';
import { WORKFLOW_REVIEW_PENDING_DAYS, WORKFLOW_REVIEW_RETENTION_DAYS } from 'manifest-shared';
import { SQL_UTC_NOW } from '../../common/utils/postgres-sql';

/** Rows handled per transaction, so one pass never holds a lock for long. */
export const WORKFLOW_REVIEW_RETENTION_BATCH = 500;
/** A pass stops after this long; the next one carries on an hour later. */
export const WORKFLOW_REVIEW_RETENTION_BUDGET_MS = 20_000;

// Next to the workflow run retention lock (4011988), so the jobs never wait on each other.
export const WORKFLOW_REVIEW_RETENTION_LOCK_KEY = 4011989;

const TRY_LOCK_SQL = `SELECT pg_try_advisory_xact_lock($1::bigint) AS acquired`;

// `created_at` is UTC wall-clock (see WorkflowReviewService).
const UTC_NOW = SQL_UTC_NOW;

/** An answer nobody looked at in time is deleted; its row says so until it goes. */
const EXPIRE_PENDING_SQL = `
  UPDATE "workflow_reviews"
  SET "status" = 'expired', "answer_encrypted" = NULL
  WHERE "id" IN (
    SELECT "id" FROM "workflow_reviews"
    WHERE "status" = 'pending' AND "created_at" < ${UTC_NOW} - ($1 * INTERVAL '1 day')
    ORDER BY "created_at" ASC
    LIMIT $2
  )
`;

const DELETE_OLD_SQL = `
  DELETE FROM "workflow_reviews"
  WHERE "id" IN (
    SELECT "id" FROM "workflow_reviews"
    WHERE "created_at" < ${UTC_NOW} - ($1 * INTERVAL '1 day')
    ORDER BY "created_at" ASC
    LIMIT $2
  )
`;

/**
 * Keeps the held answers bounded, on Manifest Cloud and on self-hosted
 * installs alike: an answer that waited `WORKFLOW_REVIEW_PENDING_DAYS` for a
 * person is deleted, and a review goes after `WORKFLOW_REVIEW_RETENTION_DAYS`.
 *
 * Each batch is its own short transaction under an advisory lock taken for
 * that transaction, so one replica works at a time, also behind a pooler.
 */
@Injectable()
export class WorkflowReviewRetentionService {
  private readonly logger = new Logger(WorkflowReviewRetentionService.name);

  constructor(private readonly dataSource: DataSource) {}

  @Cron(CronExpression.EVERY_HOUR, { name: 'workflow-review-retention', waitForCompletion: true })
  async run(): Promise<{ expired: number; deleted: number }> {
    const deadline = Date.now() + WORKFLOW_REVIEW_RETENTION_BUDGET_MS;
    const done = { expired: 0, deleted: 0 };
    try {
      // Counted batch by batch: what was done before a failure is still reported.
      await this.drain(EXPIRE_PENDING_SQL, WORKFLOW_REVIEW_PENDING_DAYS, deadline, (rows) => {
        done.expired += rows;
      });
      await this.drain(DELETE_OLD_SQL, WORKFLOW_REVIEW_RETENTION_DAYS, deadline, (rows) => {
        done.deleted += rows;
      });
    } catch (error) {
      this.logger.error(
        `Workflow review retention failed: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
    if (done.expired > 0 || done.deleted > 0) {
      this.logger.log(
        `Workflow reviews: ${done.expired} answer(s) expired, ${done.deleted} review(s) deleted`,
      );
    }
    return done;
  }

  /** Runs one statement batch after batch until nothing is left, the time is up, or another replica works. */
  private async drain(
    sql: string,
    days: number,
    deadline: number,
    count: (rows: number) => void,
  ): Promise<void> {
    while (Date.now() < deadline) {
      const batch = await this.batch(sql, days);
      if (batch === null) return;
      count(batch);
      if (batch < WORKFLOW_REVIEW_RETENTION_BATCH) return;
    }
  }

  /** The rows one batch changed; null when another replica holds the lock. */
  private batch(sql: string, days: number): Promise<number | null> {
    return this.dataSource.transaction(async (manager: EntityManager) => {
      await manager.query(`SET LOCAL lock_timeout = '250ms'`);
      await manager.query(`SET LOCAL statement_timeout = '10s'`);
      const lockRows = (await manager.query(TRY_LOCK_SQL, [
        WORKFLOW_REVIEW_RETENTION_LOCK_KEY,
      ])) as Array<{ acquired?: boolean }>;
      if (lockRows[0]?.acquired !== true) return null;
      const [, affected] = (await manager.query(sql, [days, WORKFLOW_REVIEW_RETENTION_BATCH])) as [
        unknown[],
        number,
      ];
      return affected;
    });
  }
}
