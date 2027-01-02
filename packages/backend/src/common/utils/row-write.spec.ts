import { DataSource, type EntityMetadata, type Repository } from 'typeorm';
import { AgentMessage } from '../../entities/agent-message.entity';
import { ManifestRequest } from '../../entities/request.entity';
import { insertRow, updateRows } from './row-write';

/** TypeORM's insert, without the columns it fills with DEFAULT and with our spacing. */
function withoutDefaults(sql: string): string {
  const match = /^INSERT INTO (\S+?)\((.*?)\) VALUES \((.*?)\)(.*)$/.exec(sql);
  if (!match) throw new Error(`Not an insert: ${sql}`);
  const [, table, columns, values, rest] = match;
  const sent = values.split(', ').map((value) => value !== 'DEFAULT');
  const kept = columns.split(', ').filter((_, i) => sent[i]);
  const params = kept.map((_, i) => `$${i + 1}`);
  const tail = rest.trim().replace('( ', '(').replace(' )', ')');
  return `INSERT INTO ${table} (${kept.join(', ')}) VALUES (${params.join(', ')})${tail ? ` ${tail}` : ''}`;
}

describe('row-write', () => {
  let dataSource: DataSource;
  let attempts: Repository<AgentMessage>;
  let requests: Repository<ManifestRequest>;
  let query: jest.SpyInstance;

  const attemptRow = {
    id: 'attempt-1',
    request_id: 'request-1',
    tenant_id: 'tenant-1',
    timestamp: '2027-01-01T10:00:00.000Z',
    input_tokens: 12,
    cost_usd: 0.25,
    status: 'success',
    error_message: null,
    superseded: false,
    caller_attribution: { sdk: 'openai' },
    autofix_decision: { status: 'patched' },
    tags: { team: 'core' },
    model: undefined,
  };

  beforeAll(async () => {
    dataSource = new DataSource({ type: 'postgres', entities: [AgentMessage, ManifestRequest] });
    await (dataSource as unknown as { buildMetadatas(): Promise<void> }).buildMetadatas();
    attempts = dataSource.getRepository(AgentMessage);
    requests = dataSource.getRepository(ManifestRequest);
  });

  beforeEach(() => {
    query = jest.spyOn(dataSource.manager, 'query').mockResolvedValue([]);
  });

  afterEach(() => jest.restoreAllMocks());

  /** A repository whose metadata differs from the real one where `change` says so. */
  function repoWith(change: (metadata: EntityMetadata) => void): Repository<AgentMessage> {
    const metadata = Object.create(attempts.metadata) as EntityMetadata;
    change(metadata);
    return { metadata, query: jest.fn() } as unknown as Repository<AgentMessage>;
  }

  function withColumn(flags: Record<string, unknown>): Repository<AgentMessage> {
    return repoWith((metadata) => {
      const columns = attempts.metadata.columns.map((column) =>
        column.propertyName === 'status' ? Object.assign(Object.create(column), flags) : column,
      );
      Object.defineProperty(metadata, 'columns', { value: columns });
    });
  }

  describe('insertRow', () => {
    it('sends the columns and values TypeORM sends', async () => {
      const [sql, params] = attempts
        .createQueryBuilder()
        .insert()
        .into(AgentMessage)
        .values(attemptRow)
        .updateEntity(false)
        .getQueryAndParameters();

      await expect(insertRow(attempts, attemptRow)).resolves.toBe(true);

      expect(query).toHaveBeenCalledWith(withoutDefaults(sql), params);
      expect(params).toContain('{"team":"core"}');
      expect(params[3]).toBeInstanceOf(Date);
    });

    it('writes a column under its database name', async () => {
      await insertRow(attempts, { id: 'a', autofix_decision: { status: 'patched' } });

      expect(query).toHaveBeenCalledWith(
        'INSERT INTO "agent_messages" ("id", "autofix_phoenix") VALUES ($1, $2)',
        ['a', '{"status":"patched"}'],
      );
    });

    it('ignores an existing row like orIgnore', async () => {
      const row = { id: 'r', status: 'pending', timestamp: '2027-01-01T10:00:00.000Z', tags: {} };
      const [sql, params] = requests
        .createQueryBuilder()
        .insert()
        .into(ManifestRequest)
        .values(row)
        .orIgnore()
        .updateEntity(false)
        .getQueryAndParameters();

      await expect(insertRow(requests, row, 'ignore')).resolves.toBe(true);

      expect(query).toHaveBeenCalledWith(withoutDefaults(sql), params);
      expect(query.mock.calls[0][0]).toMatch(/ ON CONFLICT DO NOTHING$/);
    });

    it('updates an existing row like orUpdate', async () => {
      const row = { id: 'r', status: 'success', duration_ms: 40, user_id: null };
      const update = ['status', 'duration_ms', 'user_id'];
      const [sql, params] = requests
        .createQueryBuilder()
        .insert()
        .into(ManifestRequest)
        .values(row)
        .orUpdate(update, ['id'])
        .updateEntity(false)
        .getQueryAndParameters();

      await expect(insertRow(requests, row, { target: ['id'], update })).resolves.toBe(true);

      expect(query).toHaveBeenCalledWith(withoutDefaults(sql), params);
      expect(query.mock.calls[0][0]).toContain(
        ' ON CONFLICT ("id") DO UPDATE SET "status" = EXCLUDED."status", "duration_ms" = EXCLUDED."duration_ms", "user_id" = EXCLUDED."user_id"',
      );
    });

    it('builds the statement of a shape of row once', async () => {
      const escape = jest.spyOn(dataSource.driver, 'escape');
      await insertRow(attempts, { id: 'a', model: 'first-shape' });
      const built = escape.mock.calls.length;
      expect(built).toBeGreaterThan(0);

      await insertRow(attempts, { id: 'b', model: 'other-value' });

      expect(escape).toHaveBeenCalledTimes(built);
      expect(query.mock.calls[1]).toEqual([query.mock.calls[0][0], ['b', 'other-value']]);
    });

    it('keeps a bounded number of statements', async () => {
      const escape = jest.spyOn(dataSource.driver, 'escape');
      const row = { id: 'r', status: 'pending' };
      const first = { target: ['id'], update: ['status'] };
      await insertRow(requests, row, first);
      const built = escape.mock.calls.length;
      await insertRow(requests, row, first);
      expect(escape).toHaveBeenCalledTimes(built);

      for (let i = 0; i < 500; i++) {
        await insertRow(requests, row, { target: ['id'], update: [`column_${i}`] });
      }
      escape.mockClear();
      await insertRow(requests, row, first);

      // The first statement went with the others when the limit was reached, so it is built again.
      expect(escape).toHaveBeenCalledTimes(built);
      expect(query.mock.calls.at(-1)?.[0]).toBe(
        'INSERT INTO "requests" ("id", "status") VALUES ($1, $2) ON CONFLICT ("id") DO UPDATE SET "status" = EXCLUDED."status"',
      );
    });

    it('quotes each part of a table in a schema', async () => {
      const repo = repoWith((metadata) => {
        metadata.tablePath = 'ledger.agent_messages';
      });

      await insertRow(repo, { id: 'a' });

      expect(repo.query).toHaveBeenCalledWith(
        'INSERT INTO "ledger"."agent_messages" ("id") VALUES ($1)',
        ['a'],
      );
    });

    it.each([
      ['an empty row', {}],
      ['a row with only undefined values', { id: undefined }],
      ['a key that is not a column', { id: 'a', not_a_column: 1 }],
      ['a value TypeORM would write as SQL', { id: 'a', timestamp: () => 'NOW()' }],
    ])('declines %s', async (_name, row) => {
      await expect(insertRow(attempts, row)).resolves.toBe(false);
      expect(query).not.toHaveBeenCalled();
    });

    it.each([
      ['no column to update', { target: ['id'], update: [] }],
      ['no conflict target', { target: [], update: ['status'] }],
    ])('declines an upsert with %s', async (_name, conflict) => {
      await expect(insertRow(requests, { id: 'r' }, conflict)).resolves.toBe(false);
      expect(query).not.toHaveBeenCalled();
    });

    it('declines a repository without metadata', async () => {
      const double = { insert: jest.fn() } as unknown as Repository<AgentMessage>;
      await expect(insertRow(double, attemptRow)).resolves.toBe(false);
    });

    it.each([
      [
        'another database',
        (m: EntityMetadata) => {
          const driver = Object.assign(Object.create(m.connection.driver), {
            options: { type: 'mysql' },
          });
          m.connection = Object.assign(Object.create(m.connection), { driver });
        },
      ],
      [
        'a version column',
        (m: EntityMetadata) => {
          m.versionColumn = m.columns[0];
        },
      ],
      [
        'an update date column',
        (m: EntityMetadata) => {
          m.updateDateColumn = m.columns[0];
        },
      ],
      [
        'a discriminator column',
        (m: EntityMetadata) => {
          m.discriminatorColumn = m.columns[0];
        },
      ],
      [
        'entity listeners',
        (m: EntityMetadata) => {
          m.listeners = [{} as never];
        },
      ],
      [
        'subscribers',
        (m: EntityMetadata) => {
          m.connection = Object.assign(Object.create(m.connection), { subscribers: [{}] });
        },
      ],
    ])('declines an entity with %s', async (_name, change) => {
      const repo = repoWith(change);
      await expect(insertRow(repo, { id: 'a' })).resolves.toBe(false);
      await expect(updateRows(repo, { id: 'a' }, { status: 'success' })).resolves.toBeNull();
      expect(repo.query).not.toHaveBeenCalled();
    });

    it.each([
      ['an embedded column', { embeddedMetadata: {} }],
      ['a relation column', { relationMetadata: {} }],
      ['a virtual column', { isVirtual: true }],
      ['a column that is not inserted', { isInsert: false }],
    ])('declines %s', async (_name, flags) => {
      const repo = withColumn(flags);
      await expect(insertRow(repo, { id: 'a', status: 'pending' })).resolves.toBe(false);
      await expect(insertRow(repo, { id: 'a' })).resolves.toBe(true);
    });
  });

  describe('updateRows', () => {
    it('sends the update TypeORM sends', async () => {
      const patch = { status: 'success', error_message: null, tags: { team: 'core' } };
      const [sql, params] = attempts
        .createQueryBuilder()
        .update(AgentMessage)
        .set(patch)
        .where({ id: 'attempt-1', status: 'pending' })
        .getQueryAndParameters();
      query.mockResolvedValue([[], 1]);

      const result = await updateRows(attempts, { id: 'attempt-1', status: 'pending' }, patch);

      expect(result).toEqual({ affected: 1 });
      expect(query).toHaveBeenCalledWith(
        sql.replace('WHERE (', 'WHERE ').replace(/\)$/, ''),
        params,
      );
    });

    it('writes the columns in the order of the entity, whatever the order of the keys', async () => {
      await updateRows(attempts, { id: 'a' }, { model: 'm', duration_ms: 5, recording_key: 'k' });

      expect(query).toHaveBeenCalledWith(
        'UPDATE "agent_messages" SET "recording_key" = $1, "duration_ms" = $2, "model" = $3 WHERE "id" = $4',
        ['k', 5, 'm', 'a'],
      );
    });

    it('skips the values that are undefined', async () => {
      await updateRows(attempts, { id: 'a' }, { status: 'failed', error_code: undefined });

      expect(query).toHaveBeenCalledWith(
        'UPDATE "agent_messages" SET "status" = $1 WHERE "id" = $2',
        ['failed', 'a'],
      );
    });

    it('reports that no row matched', async () => {
      query.mockResolvedValue([[], 0]);
      await expect(updateRows(attempts, { id: 'a' }, { status: 'failed' })).resolves.toEqual({
        affected: 0,
      });
    });

    it.each([[undefined], [[[], 'one']]])(
      'leaves the count out when the driver answers %p',
      async (answer) => {
        query.mockResolvedValue(answer);
        await expect(updateRows(attempts, { id: 'a' }, { status: 'failed' })).resolves.toEqual({
          affected: undefined,
        });
      },
    );

    it.each([
      ['nothing to set', { id: 'a' }, {}],
      ['no criteria', {}, { status: 'failed' }],
      ['a null criterion', { id: 'a', error_code: null }, { status: 'failed' }],
      ['a criterion that is not a plain value', { id: { in: ['a'] } }, { status: 'failed' }],
      ['a criterion that is not a column', { id: 'a', nope: 1 }, { status: 'failed' }],
      ['a change that is not a column', { id: 'a' }, { nope: 1 }],
    ])('declines %s', async (_name, criteria, patch) => {
      await expect(updateRows(attempts, criteria, patch)).resolves.toBeNull();
      expect(query).not.toHaveBeenCalled();
    });

    it('declines a column that is not updated, or compared through a transformer', async () => {
      await expect(
        updateRows(withColumn({ isUpdate: false }), { id: 'a' }, { status: 'failed' }),
      ).resolves.toBeNull();
      await expect(
        updateRows(withColumn({ transformer: {} }), { status: 'pending' }, { model: 'm' }),
      ).resolves.toBeNull();
    });

    it('declines a repository without metadata', async () => {
      const double = { update: jest.fn() } as unknown as Repository<AgentMessage>;
      await expect(updateRows(double, { id: 'a' }, { status: 'failed' })).resolves.toBeNull();
    });
  });
});
