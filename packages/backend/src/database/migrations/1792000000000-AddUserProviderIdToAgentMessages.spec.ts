import { QueryRunner } from 'typeorm';

import { AddUserProviderIdToAgentMessages1792000000000 } from './1792000000000-AddUserProviderIdToAgentMessages';

describe('AddUserProviderIdToAgentMessages1792000000000', () => {
  const migration = new AddUserProviderIdToAgentMessages1792000000000();
  let queries: string[];
  let queryRunner: QueryRunner;

  beforeEach(() => {
    queries = [];
    queryRunner = {
      query: jest.fn(async (sql: string) => {
        queries.push(sql);
      }),
    } as unknown as QueryRunner;
  });

  describe('up', () => {
    it('does no inline historical backfill — that runs post-deploy', async () => {
      await migration.up(queryRunner);

      expect(queries.some((q) => q.includes('UPDATE "agent_messages"'))).toBe(false);
      // add column, add FK, create index — nothing else.
      expect(queries).toHaveLength(3);
    });
  });
});
