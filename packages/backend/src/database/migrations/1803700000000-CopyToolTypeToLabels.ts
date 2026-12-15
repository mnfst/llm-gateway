import { Logger } from '@nestjs/common';
import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Spec 01, S7: the tool a key was created for becomes the label
 * `tool: <platform>` on every live key (C11). The agent_platform column stays.
 * Past requests keep the labels they carried, so their tool reads as "no label".
 *
 * Every value of AGENT_PLATFORMS matches [a-z0-9_-]. A stored value outside it
 * is lowercased and logged. A value still not a valid label value after that
 * (empty, over 100 characters, a comma, an equals sign or a control
 * character), and a key that already holds the 10 labels a key may carry, are
 * left without the label and logged, so the migration never writes a label the
 * API would refuse.
 */
const TOOL_VALUE = `CASE WHEN a.agent_platform ~ '^[a-z0-9_-]+$' THEN a.agent_platform ELSE lower(btrim(a.agent_platform)) END`;
const LIVE_KEY = `a.agent_platform IS NOT NULL AND a.is_playground = false AND a.deleted_at IS NULL`;
const VALID_VALUE = (value: string) =>
  `length(${value}) BETWEEN 1 AND 100 AND ${value} !~ '[,=[:cntrl:]]'`;
const LABEL_COUNT = `(SELECT count(*) FROM jsonb_object_keys(a.labels))`;

export class CopyToolTypeToLabels1803700000000 implements MigrationInterface {
  name = 'CopyToolTypeToLabels1803700000000';
  private readonly logger = new Logger('CopyToolTypeToLabels');

  public async up(queryRunner: QueryRunner): Promise<void> {
    const odd: Array<{ id: string; agent_platform: string; tool: string; valid: boolean }> =
      await queryRunner.query(
        `SELECT a.id, a.agent_platform, ${TOOL_VALUE} AS tool, (${VALID_VALUE(TOOL_VALUE)}) AS valid
         FROM "agents" a
         WHERE ${LIVE_KEY} AND NOT (a.labels ? 'tool') AND a.agent_platform !~ '^[a-z0-9_-]+$'`,
      );
    for (const row of odd) {
      this.logger.warn(
        row.valid
          ? `Key ${row.id}: tool "${row.agent_platform}" is stored as tool: ${row.tool}`
          : `Key ${row.id}: tool "${row.agent_platform}" is not a valid label value, no tool label added`,
      );
    }
    const full: Array<{ id: string }> = await queryRunner.query(
      `SELECT a.id FROM "agents" a
       WHERE ${LIVE_KEY} AND NOT (a.labels ? 'tool') AND ${LABEL_COUNT} >= 10`,
    );
    for (const row of full) {
      this.logger.warn(`Key ${row.id} already holds 10 labels, no tool label added`);
    }

    await queryRunner.query(
      `UPDATE "agents" a SET "labels" = a.labels || jsonb_build_object('tool', ${TOOL_VALUE})
       WHERE ${LIVE_KEY} AND NOT (a.labels ? 'tool')
         AND ${VALID_VALUE(TOOL_VALUE)} AND ${LABEL_COUNT} < 10`,
    );
    await queryRunner.query(
      `INSERT INTO "tenant_labels" ("tenant_id", "name", "value")
       SELECT DISTINCT a.tenant_id, 'tool', a.labels->>'tool' FROM "agents" a
       WHERE ${LIVE_KEY} AND a.labels->>'tool' = ${TOOL_VALUE}
       ON CONFLICT DO NOTHING`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `DELETE FROM "tenant_labels" t USING "agents" a
       WHERE t.tenant_id = a.tenant_id AND t.name = 'tool' AND t.value = ${TOOL_VALUE}
         AND a.agent_platform IS NOT NULL AND a.is_playground = false`,
    );
    await queryRunner.query(
      `UPDATE "agents" a SET "labels" = a.labels - 'tool'
       WHERE a.agent_platform IS NOT NULL AND a.labels->>'tool' = ${TOOL_VALUE}`,
    );
  }
}
