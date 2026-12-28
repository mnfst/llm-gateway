import { DataSource } from 'typeorm';

const MIGRATION = 'AddModelAccess1804200000000';

const CONNECTION_COLUMNS = `"id", "tenant_id", "provider", "auth_type", "label", "is_active", "api_key_encrypted", "cached_models"`;

async function insertConnection(ds: DataSource, id: string, label: string): Promise<void> {
  await ds.query(
    `INSERT INTO "tenant_providers" (${CONNECTION_COLUMNS})
     VALUES ($1, 't1', 'openai', 'api_key', $2, true, 'secret', '[{"id":"gpt-5.5"}]')`,
    [id, label],
  );
}

/** Reverts every migration down to the one under test, included: later ones sit on top of it. */
async function revertToBefore(ds: DataSource): Promise<void> {
  let last: string;
  do {
    const rows: Array<{ name: string }> = await ds.query(
      `SELECT "name" FROM "migrations" ORDER BY "id" DESC LIMIT 1`,
    );
    last = rows[0].name;
    await ds.undoLastMigration({ transaction: 'each' });
  } while (last !== MIGRATION);
}

describe('AddModelAccess on an install that already has data (e2e)', () => {
  let ds: DataSource;

  beforeAll(async () => {
    ds = new DataSource({
      type: 'postgres',
      url:
        process.env['DATABASE_URL'] ?? 'postgresql://myuser:mypassword@localhost:5432/mydatabase',
      entities: ['src/entities/!(*.spec).ts'],
      migrations: ['src/database/migrations/!(*.spec).ts'],
      synchronize: false,
      dropSchema: true,
      logging: false,
    });
    await ds.initialize();
    await ds.runMigrations({ transaction: 'each' });
    // Go back to the schema an existing install has.
    await revertToBefore(ds);

    await ds.query(`INSERT INTO "tenants" ("id", "name", "is_active") VALUES ('t1', 't1', true)`);
    await ds.query(
      `INSERT INTO "agents" ("id", "tenant_id", "name", "is_playground") VALUES ('a1', 't1', 'a1', false)`,
    );
    await insertConnection(ds, 'c1', 'Main');
  }, 120_000);

  afterAll(async () => {
    if (ds?.isInitialized) await ds.destroy();
  });

  const snapshot = () => ds.query(`SELECT ${CONNECTION_COLUMNS} FROM "tenant_providers"`);

  it('changes nothing for existing connections and keys', async () => {
    const before = await snapshot();
    await ds.runMigrations({ transaction: 'each' });

    expect(await snapshot()).toEqual(before);
    expect(
      await ds.query(`SELECT "model_selection", "removed_at" FROM "tenant_providers"`),
    ).toEqual([{ model_selection: null, removed_at: null }]);
    expect(await ds.query(`SELECT "allowed_models" FROM "agents"`)).toEqual([
      { allowed_models: null },
    ]);
  });

  it('frees the name of a removed connection only', async () => {
    await expect(insertConnection(ds, 'c2', 'main')).rejects.toThrow(/duplicate key/);
    await ds.query(
      `UPDATE "tenant_providers" SET "removed_at" = now(), "is_active" = false WHERE "id" = 'c1'`,
    );
    await insertConnection(ds, 'c2', 'main');
  });

  it('deletes the redirects of a deleted key', async () => {
    await ds.query(
      `INSERT INTO "model_redirects" ("id", "tenant_id", "agent_id", "from_provider", "from_model", "to_route")
       VALUES ('r1', 't1', 'a1', 'openai', 'gpt-5.5', '{}')`,
    );
    await ds.query(`DELETE FROM "agents" WHERE "id" = 'a1'`);
    expect(await ds.query(`SELECT "id" FROM "model_redirects"`)).toEqual([]);
  });

  it('can be reverted when a removed connection shares its name with a new one', async () => {
    await revertToBefore(ds);
    expect(await ds.query(`SELECT "id", "label" FROM "tenant_providers" ORDER BY "id"`)).toEqual([
      { id: 'c1', label: 'Main (c1)' },
      { id: 'c2', label: 'main' },
    ]);
    await ds.runMigrations({ transaction: 'each' });
  });
});
