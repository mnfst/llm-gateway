import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Partial GIN indexes behind every tag filter. Built CONCURRENTLY so request
 * writes continue during deploy, which is why this migration runs outside a
 * transaction.
 *
 * Postgres uses a partial index only when the query repeats its predicate, so
 * every tag filter writes both `tags @> :pair` and `tags <> '{}'::jsonb`.
 */
export class AddTagIndexes1803500000000 implements MigrationInterface {
  name = 'AddTagIndexes1803500000000';
  transaction = false;

  static readonly INDEXES = [
    { table: 'agent_messages', index: 'IDX_agent_messages_tags' },
    { table: 'requests', index: 'IDX_requests_tags' },
  ] as const;

  public async up(queryRunner: QueryRunner): Promise<void> {
    for (const { table, index } of AddTagIndexes1803500000000.INDEXES) {
      // A CONCURRENTLY build that failed half-way leaves an INVALID index under
      // the final name, which IF NOT EXISTS would then keep forever.
      if (await this.indexIsInvalid(queryRunner, index)) {
        await queryRunner.query(`DROP INDEX CONCURRENTLY IF EXISTS "${index}"`);
      }
      await queryRunner.query(
        `CREATE INDEX CONCURRENTLY IF NOT EXISTS "${index}" ON "${table}" USING gin ("tags" jsonb_path_ops) WHERE "tags" <> '{}'::jsonb`,
      );
    }
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    for (const { index } of AddTagIndexes1803500000000.INDEXES) {
      await queryRunner.query(`DROP INDEX CONCURRENTLY IF EXISTS "${index}"`);
    }
  }

  private async indexIsInvalid(queryRunner: QueryRunner, indexName: string): Promise<boolean> {
    const rows: unknown[] = await queryRunner.query(
      `SELECT 1 FROM pg_index i JOIN pg_class c ON c.oid = i.indexrelid WHERE c.relname = $1 AND NOT i.indisvalid`,
      [indexName],
    );
    return rows.length > 0;
  }
}
