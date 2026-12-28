import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Lets a limit alert whose email failed be sent again: when, and how many times
 * it failed. Existing rows get no retry, so an upgrade sends no old alert.
 *
 * Both columns are added without a table rewrite. A blocked request reads
 * notification_logs, so lock_timeout makes the migration fail fast rather than
 * queue behind a long query.
 */
export class AddAlertEmailRetry1804100000000 implements MigrationInterface {
  name = 'AddAlertEmailRetry1804100000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await this.alter(
      queryRunner,
      `ADD COLUMN "email_retry_at" timestamptz, ADD COLUMN "email_failures" smallint NOT NULL DEFAULT 0`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await this.alter(queryRunner, `DROP COLUMN "email_failures", DROP COLUMN "email_retry_at"`);
  }

  /** `migration:revert` runs outside a transaction, where SET LOCAL has no effect. */
  private async alter(queryRunner: QueryRunner, change: string): Promise<void> {
    const local = queryRunner.isTransactionActive;
    await queryRunner.query(`SET ${local ? 'LOCAL ' : ''}lock_timeout = '5s'`);
    try {
      await queryRunner.query(`ALTER TABLE "notification_logs" ${change}`);
    } finally {
      if (!local) await queryRunner.query('RESET lock_timeout');
    }
  }
}
