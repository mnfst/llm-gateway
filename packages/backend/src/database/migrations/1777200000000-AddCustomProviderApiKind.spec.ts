import { AddCustomProviderApiKind1777200000000 } from './1777200000000-AddCustomProviderApiKind';

describe('AddCustomProviderApiKind1777200000000', () => {
  const migration = new AddCustomProviderApiKind1777200000000();

  it('creates a non-null varchar column defaulting to openai', async () => {
    const addColumn = jest.fn();
    await migration.up({ addColumn } as never);
    const column = addColumn.mock.calls[0][1];
    expect(column.type).toBe('varchar');
    expect(column.isNullable).toBe(false);
    expect(column.default).toBe("'openai'");
  });
});
