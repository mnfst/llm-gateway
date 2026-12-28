import { QueryRunner } from 'typeorm';
import { DropPlanCostsFromDailyUsage1804300000000 } from './1804300000000-DropPlanCostsFromDailyUsage';

describe('DropPlanCostsFromDailyUsage1804300000000', () => {
  const run = async (direction: 'up' | 'down') => {
    const query = jest.fn().mockResolvedValue(undefined);
    await new DropPlanCostsFromDailyUsage1804300000000()[direction]({
      query,
    } as unknown as QueryRunner);
    expect(query).toHaveBeenCalledTimes(1);
    return query.mock.calls[0][0] as string;
  };

  it('takes the costs of plans and local models out of the counted days', async () => {
    const sql = await run('up');
    expect(sql).toContain('GREATEST(u."cost_usd" - plan."cost", 0)');
    expect(sql).toContain(`"auth_type" IN ('subscription', 'local')`);
    expect(sql).toContain('"agent_usage_rolled_up_at" IS NOT NULL');
  });

  it('puts them back on revert', async () => {
    expect(await run('down')).toContain('u."cost_usd" + plan."cost"');
  });
});
