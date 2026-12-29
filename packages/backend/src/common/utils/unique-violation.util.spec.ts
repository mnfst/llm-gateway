import { QueryFailedError } from 'typeorm';
import { isUniqueViolationOn } from './unique-violation.util';

const refusal = (code: string, table: string) =>
  new QueryFailedError('INSERT', [], Object.assign(new Error('refused'), { code, table }));

describe('isUniqueViolationOn', () => {
  it('recognises a duplicate in the given table', () => {
    expect(isUniqueViolationOn('tenants', refusal('23505', 'tenants'))).toBe(true);
  });

  it('ignores a duplicate in another table', () => {
    expect(isUniqueViolationOn('tenants', refusal('23505', 'agents'))).toBe(false);
  });

  it('ignores any other failure', () => {
    expect(isUniqueViolationOn('tenants', refusal('23503', 'tenants'))).toBe(false);
    expect(isUniqueViolationOn('tenants', new Error('duplicate key'))).toBe(false);
  });
});
