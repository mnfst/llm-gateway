import type { QueryRunner } from 'typeorm';
import { AddTenantProviderCredentialsFailedAt1804800000000 } from './1804800000000-AddTenantProviderCredentialsFailedAt';

describe('AddTenantProviderCredentialsFailedAt1804800000000', () => {
  it('adds a nullable column and drops it', async () => {
    const query = jest.fn().mockResolvedValue(undefined);
    const migration = new AddTenantProviderCredentialsFailedAt1804800000000();
    await migration.up({ query } as unknown as QueryRunner);
    expect(query.mock.calls[0][0]).toMatch(
      /ADD COLUMN IF NOT EXISTS "credentials_failed_at" timestamp$/,
    );
    await migration.down({ query } as unknown as QueryRunner);
    expect(query.mock.calls[1][0]).toContain('DROP COLUMN IF EXISTS "credentials_failed_at"');
  });
});
