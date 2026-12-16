import type { QueryRunner } from 'typeorm';
import { AddCustomProviderCatalogLink1803400000000 } from './1803400000000-AddCustomProviderCatalogLink';

describe('AddCustomProviderCatalogLink1803400000000', () => {
  it('adds and drops the nullable catalog link', async () => {
    const query = jest.fn().mockResolvedValue(undefined);
    const migration = new AddCustomProviderCatalogLink1803400000000();
    await migration.up({ query } as unknown as QueryRunner);
    await migration.down({ query } as unknown as QueryRunner);
    expect(query.mock.calls[0][0]).toContain('ADD COLUMN IF NOT EXISTS "catalog_provider_id"');
    expect(query.mock.calls[1][0]).toContain('DROP COLUMN IF EXISTS "catalog_provider_id"');
  });
});
