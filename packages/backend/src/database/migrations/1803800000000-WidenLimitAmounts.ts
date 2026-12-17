import { MigrationInterface, QueryRunner } from 'typeorm';

const COLUMNS: ReadonlyArray<[table: string, column: string]> = [
  ['notification_rules', 'threshold'],
  ['notification_logs', 'actual_value'],
  ['notification_logs', 'threshold_value'],
];

/**
 * Limit amounts below 10^14 (numeric(20,6)): numeric(15,6) stopped at
 * 999,999,999.999999, so a threshold of a billion tokens answered a 500, and so
 * would the log of an alert past a billion tokens. Thresholds are capped at
 * MAX_LIMIT_THRESHOLD (10^12) by the API.
 *
 * Raising the precision of a numeric at the same scale rewrites no table, but
 * the ALTER still takes an ACCESS EXCLUSIVE lock on notification_rules, which
 * the proxy reads on every request. As in 1803600000000, lock_timeout makes
 * the migration fail fast rather than queue every proxy request behind it.
 *
 * `down` narrows back, and fails (changing nothing) while a stored amount
 * does not fit numeric(15,6): lower those limits first.
 */
export class WidenLimitAmounts1803800000000 implements MigrationInterface {
  name = 'WidenLimitAmounts1803800000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await this.alterAll(queryRunner, 'numeric(20,6)');
  }

  /**
   * All or nothing: `migration:revert` runs with `--transaction none`, and a
   * value that no longer fits (or a lock timeout) on the second or third column
   * must not leave the first one narrowed while the migration stays applied.
   */
  public async down(queryRunner: QueryRunner): Promise<void> {
    const ownTransaction = !queryRunner.isTransactionActive;
    if (ownTransaction) await queryRunner.startTransaction();
    try {
      await this.alterAll(queryRunner, 'numeric(15,6)');
      if (ownTransaction) await queryRunner.commitTransaction();
    } catch (error) {
      if (ownTransaction) await queryRunner.rollbackTransaction();
      throw error;
    }
  }

  private async alterAll(queryRunner: QueryRunner, type: string): Promise<void> {
    await this.withBoundedLockWait(queryRunner, async () => {
      for (const [table, column] of COLUMNS) {
        await queryRunner.query(`ALTER TABLE "${table}" ALTER COLUMN "${column}" TYPE ${type}`);
      }
    });
  }

  private async withBoundedLockWait(
    queryRunner: QueryRunner,
    change: () => Promise<void>,
  ): Promise<void> {
    if (queryRunner.isTransactionActive) {
      await queryRunner.query(`SET LOCAL lock_timeout = '5s'`);
      await change();
      return;
    }
    await queryRunner.query(`SET lock_timeout = '5s'`);
    try {
      await change();
    } finally {
      await queryRunner.query(`RESET lock_timeout`);
    }
  }
}
