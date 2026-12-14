import { QueryRunner } from 'typeorm';
import { AddProviderModelAllowlist1803700000000 } from './1803700000000-AddProviderModelAllowlist';

describe('AddProviderModelAllowlist1803700000000', () => {
  const run = async (direction: 'up' | 'down') => {
    const query = jest.fn().mockResolvedValue(undefined);
    await new AddProviderModelAllowlist1803700000000()[direction]({
      query,
    } as unknown as QueryRunner);
    return query.mock.calls.map((call) => call[0] as string).join('\n');
  };

  it('adds a nullable text column', async () => {
    expect(await run('up')).toContain(
      'ALTER TABLE "tenant_providers" ADD COLUMN IF NOT EXISTS "model_allowlist" text',
    );
  });

  it('drops the column', async () => {
    expect(await run('down')).toContain('DROP COLUMN IF EXISTS "model_allowlist"');
  });
});
