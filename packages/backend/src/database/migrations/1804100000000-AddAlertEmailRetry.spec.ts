import { QueryRunner } from 'typeorm';
import { AddAlertEmailRetry1804100000000 } from './1804100000000-AddAlertEmailRetry';

describe('AddAlertEmailRetry1804100000000', () => {
  const run = async (direction: 'up' | 'down', isTransactionActive: boolean, fails = false) => {
    const queries: string[] = [];
    const query = async (sql: string) => {
      queries.push(sql);
      if (fails && sql.startsWith('ALTER')) throw new Error('lock timeout');
    };
    const runner = { isTransactionActive, query } as unknown as QueryRunner;
    const done = new AddAlertEmailRetry1804100000000()[direction](runner);
    if (fails) await expect(done).rejects.toThrow('lock timeout');
    else await done;
    return queries;
  };

  it('adds the two columns with a bounded lock wait', async () => {
    expect(await run('up', true)).toEqual([
      `SET LOCAL lock_timeout = '5s'`,
      `ALTER TABLE "notification_logs" ADD COLUMN "email_retry_at" timestamptz, ADD COLUMN "email_failures" smallint NOT NULL DEFAULT 0`,
    ]);
  });

  it('drops them, and resets the lock wait outside a transaction, even on failure', async () => {
    const expected = [
      `SET lock_timeout = '5s'`,
      `ALTER TABLE "notification_logs" DROP COLUMN "email_failures", DROP COLUMN "email_retry_at"`,
      'RESET lock_timeout',
    ];
    expect(await run('down', false)).toEqual(expected);
    expect(await run('down', false, true)).toEqual(expected);
  });
});
