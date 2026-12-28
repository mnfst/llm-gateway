import { QueryRunner } from 'typeorm';
import { AddModelAccess1804200000000 } from './1804200000000-AddModelAccess';

describe('AddModelAccess1804200000000', () => {
  const run = async (direction: 'up' | 'down', isTransactionActive: boolean, fails = false) => {
    const queries: string[] = [];
    const query = async (sql: string) => {
      queries.push(sql);
      if (fails && !sql.includes('lock_timeout')) throw new Error('lock timeout');
    };
    const runner = { isTransactionActive, query } as unknown as QueryRunner;
    const done = new AddModelAccess1804200000000()[direction](runner);
    if (fails) await expect(done).rejects.toThrow('lock timeout');
    else await done;
    return queries;
  };

  it('bounds the lock wait to its transaction', async () => {
    const queries = await run('up', true);
    expect(queries[0]).toBe(`SET LOCAL lock_timeout = '5s'`);
    expect(queries).not.toContain('RESET lock_timeout');
  });

  it('resets the lock wait outside a transaction, even on failure', async () => {
    expect((await run('down', false)).at(-1)).toBe('RESET lock_timeout');
    expect((await run('down', false, true)).at(-1)).toBe('RESET lock_timeout');
  });
});
