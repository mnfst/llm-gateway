import { QueryRunner } from 'typeorm';
import { WidenLimitAmounts1803800000000 } from './1803800000000-WidenLimitAmounts';

function fakeRunner(
  isTransactionActive = true,
  failOn?: string,
): { runner: QueryRunner; queries: string[] } {
  const queries: string[] = [];
  const runner = {
    isTransactionActive,
    query: async (sql: string) => {
      queries.push(sql);
      if (failOn && sql.includes(failOn)) throw new Error('lock timeout');
    },
  } as unknown as QueryRunner;
  return { runner, queries };
}

describe('WidenLimitAmounts1803800000000', () => {
  it('up widens the threshold and both log amounts, with a bounded lock wait', async () => {
    const { runner, queries } = fakeRunner();
    await new WidenLimitAmounts1803800000000().up(runner);
    expect(queries).toEqual([
      `SET LOCAL lock_timeout = '5s'`,
      `ALTER TABLE "notification_rules" ALTER COLUMN "threshold" TYPE numeric(20,6)`,
      `ALTER TABLE "notification_logs" ALTER COLUMN "actual_value" TYPE numeric(20,6)`,
      `ALTER TABLE "notification_logs" ALTER COLUMN "threshold_value" TYPE numeric(20,6)`,
    ]);
  });

  it('down narrows the three columns back', async () => {
    const { runner, queries } = fakeRunner();
    await new WidenLimitAmounts1803800000000().down(runner);
    expect(queries.slice(1)).toEqual([
      `ALTER TABLE "notification_rules" ALTER COLUMN "threshold" TYPE numeric(15,6)`,
      `ALTER TABLE "notification_logs" ALTER COLUMN "actual_value" TYPE numeric(15,6)`,
      `ALTER TABLE "notification_logs" ALTER COLUMN "threshold_value" TYPE numeric(15,6)`,
    ]);
  });

  it('sets and resets the session lock timeout outside a transaction', async () => {
    const { runner, queries } = fakeRunner(false);
    await new WidenLimitAmounts1803800000000().up(runner);
    expect(queries[0]).toBe(`SET lock_timeout = '5s'`);
    expect(queries).toHaveLength(5);
    expect(queries.at(-1)).toBe('RESET lock_timeout');
  });

  it('resets the lock timeout even when a change fails', async () => {
    const { runner, queries } = fakeRunner(false, 'actual_value');
    await expect(new WidenLimitAmounts1803800000000().up(runner)).rejects.toThrow('lock timeout');
    expect(queries.at(-1)).toBe('RESET lock_timeout');
  });

  describe('down outside a transaction (migration:revert --transaction none)', () => {
    function revertRunner(failOn?: string) {
      const calls: string[] = [];
      const runner = {
        isTransactionActive: false,
        startTransaction: jest.fn(async () => {
          calls.push('START');
          runner.isTransactionActive = true;
        }),
        commitTransaction: jest.fn(async () => {
          calls.push('COMMIT');
        }),
        rollbackTransaction: jest.fn(async () => {
          calls.push('ROLLBACK');
        }),
        query: async (sql: string) => {
          calls.push(sql);
          if (failOn && sql.includes(failOn)) throw new Error('numeric field overflow');
        },
      };
      return { runner: runner as unknown as QueryRunner, calls };
    }

    it('narrows the three columns in one transaction of its own', async () => {
      const { runner, calls } = revertRunner();
      await new WidenLimitAmounts1803800000000().down(runner);
      expect(calls[0]).toBe('START');
      expect(calls[1]).toBe(`SET LOCAL lock_timeout = '5s'`);
      expect(calls).toHaveLength(6);
      expect(calls.at(-1)).toBe('COMMIT');
    });

    it('rolls the first narrowing back when a later column does not fit', async () => {
      const { runner, calls } = revertRunner('"threshold_value"');
      await expect(new WidenLimitAmounts1803800000000().down(runner)).rejects.toThrow(
        'numeric field overflow',
      );
      expect(calls.at(-1)).toBe('ROLLBACK');
      expect(calls).not.toContain('COMMIT');
    });
  });
});
