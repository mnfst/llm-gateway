import type { QueryRunner } from 'typeorm';
import { AddCustomProviderKnownModels1804700000000 } from './1804700000000-AddCustomProviderKnownModels';

describe('AddCustomProviderKnownModels1804700000000', () => {
  it('adds a nullable column and drops it', async () => {
    const query = jest.fn().mockResolvedValue(undefined);
    const migration = new AddCustomProviderKnownModels1804700000000();
    await migration.up({ query } as unknown as QueryRunner);
    expect(query.mock.calls[0][0]).toMatch(/ADD COLUMN IF NOT EXISTS "known_models" text$/);
    await migration.down({ query } as unknown as QueryRunner);
    expect(query.mock.calls[1][0]).toContain('DROP COLUMN IF EXISTS "known_models"');
  });
});
