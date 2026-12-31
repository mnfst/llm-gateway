import type { QueryRunner } from 'typeorm';
import { CreateModelCatalogSnapshots1804600000000 } from './1804600000000-CreateModelCatalogSnapshots';

describe('CreateModelCatalogSnapshots1804600000000', () => {
  it('creates and drops the table', async () => {
    const query = jest.fn().mockResolvedValue(undefined);
    const migration = new CreateModelCatalogSnapshots1804600000000();
    await migration.up({ query } as unknown as QueryRunner);
    await migration.down({ query } as unknown as QueryRunner);
    expect(query.mock.calls[0][0]).toContain(
      'CREATE TABLE IF NOT EXISTS "model_catalog_snapshots"',
    );
    expect(query.mock.calls[1][0]).toContain('DROP TABLE IF EXISTS "model_catalog_snapshots"');
  });
});
