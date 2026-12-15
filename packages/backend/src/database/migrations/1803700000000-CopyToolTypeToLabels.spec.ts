import { Logger } from '@nestjs/common';
import { QueryRunner } from 'typeorm';
import { CopyToolTypeToLabels1803700000000 } from './1803700000000-CopyToolTypeToLabels';

function fakeRunner(answers: unknown[][] = []): { runner: QueryRunner; queries: string[] } {
  const queries: string[] = [];
  const runner = {
    query: async (sql: string) => {
      queries.push(sql);
      return answers.shift() ?? [];
    },
  } as unknown as QueryRunner;
  return { runner, queries };
}

describe('CopyToolTypeToLabels1803700000000', () => {
  let warn: jest.SpyInstance;

  beforeEach(() => {
    warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
  });

  afterEach(() => warn.mockRestore());

  it('up gives live keys tool: <platform> and records the pairs', async () => {
    const { runner, queries } = fakeRunner();
    await new CopyToolTypeToLabels1803700000000().up(runner);
    expect(queries).toHaveLength(4);
    const [odd, full, update, insert] = queries;
    expect(odd).toContain(`a.agent_platform !~ '^[a-z0-9_-]+$'`);
    expect(full).toContain('>= 10');
    expect(update).toContain(
      `UPDATE "agents" a SET "labels" = a.labels || jsonb_build_object('tool',`,
    );
    expect(update).toContain('a.is_playground = false AND a.deleted_at IS NULL');
    expect(update).toContain(`NOT (a.labels ? 'tool')`);
    expect(update).toContain('lower(btrim(a.agent_platform))');
    expect(update).toContain('< 10');
    expect(insert).toContain(`INSERT INTO "tenant_labels" ("tenant_id", "name", "value")`);
    expect(insert).toContain('ON CONFLICT DO NOTHING');
    expect(warn).not.toHaveBeenCalled();
  });

  it('up logs a lowercased value, a value it cannot store and a full key', async () => {
    const { runner } = fakeRunner([
      [
        { id: 'k1', agent_platform: 'OpenClaw', tool: 'openclaw', valid: true },
        { id: 'k2', agent_platform: 'a,b', tool: 'a,b', valid: false },
      ],
      [{ id: 'k3' }],
    ]);
    await new CopyToolTypeToLabels1803700000000().up(runner);
    expect(warn).toHaveBeenCalledWith('Key k1: tool "OpenClaw" is stored as tool: openclaw');
    expect(warn).toHaveBeenCalledWith(
      'Key k2: tool "a,b" is not a valid label value, no tool label added',
    );
    expect(warn).toHaveBeenCalledWith('Key k3 already holds 10 labels, no tool label added');
  });

  it('down deletes the tool pairs, then removes tool where it equals the platform', async () => {
    const { runner, queries } = fakeRunner();
    await new CopyToolTypeToLabels1803700000000().down(runner);
    expect(queries).toHaveLength(2);
    expect(queries[0]).toContain(`DELETE FROM "tenant_labels" t USING "agents" a`);
    expect(queries[0]).toContain(`t.name = 'tool'`);
    expect(queries[1]).toContain(`SET "labels" = a.labels - 'tool'`);
    expect(queries[1]).toContain(`a.labels->>'tool' =`);
  });
});
