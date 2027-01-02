import type { EntityMetadata, ObjectLiteral, Repository } from 'typeorm';
import type { ColumnMetadata } from 'typeorm/metadata/ColumnMetadata';

/**
 * Writes one row with a statement that is built once per shape of row.
 *
 * TypeORM builds the SQL of every insert and update again from the entity
 * metadata. For the two ledger tables the proxy writes on each request, that
 * cost more CPU than forwarding the request. These functions send the same
 * columns and the same values (prepared by TypeORM's driver, so dates and JSON
 * columns are stored alike), and keep the statement text.
 *
 * They only take what they write exactly as TypeORM does: plain columns of a
 * plain entity on PostgreSQL. Anything else is declined (`false` / `null`)
 * and the caller writes it with TypeORM. So does a repository without
 * metadata, which is what unit tests pass.
 */

/** What an insert does when the row already exists. Column names are database names. */
export type InsertConflict = 'ignore' | { target: readonly string[]; update: readonly string[] };

type Row = Record<string, unknown>;
type ColumnFlag = 'isInsert' | 'isUpdate';

const STATEMENTS_MAX = 500;
const statements = new WeakMap<EntityMetadata, Map<string, string>>();

/** Inserts `row`. False when the row must go through TypeORM instead. */
export async function insertRow<T extends ObjectLiteral>(
  repo: Repository<T>,
  values: object,
  conflict?: InsertConflict,
): Promise<boolean> {
  const row = values as Row;
  const metadata = plainEntity(repo);
  const columns = metadata && plainColumns(metadata, row, 'isInsert');
  if (!metadata || !columns) return false;
  if (typeof conflict === 'object' && !(conflict.target.length && conflict.update.length)) {
    return false;
  }
  const key = `insert|${names(columns)}|${conflictKey(conflict)}`;
  const sql = statement(metadata, key, () => insertSql(metadata, columns, conflict));
  await repo.query(sql, parameters(metadata, columns, row));
  return true;
}

/**
 * Sets the columns of `changes` on the rows whose columns equal `equals`.
 * Null when the update must go through TypeORM instead.
 */
export async function updateRows<T extends ObjectLiteral>(
  repo: Repository<T>,
  equals: object,
  changes: object,
): Promise<{ affected?: number } | null> {
  const criteria = equals as Row;
  const patch = changes as Row;
  const metadata = plainEntity(repo);
  const set = metadata && plainColumns(metadata, patch, 'isUpdate');
  const where = metadata && plainColumns(metadata, criteria);
  if (!metadata || !set || !where || !where.every((c) => isEqualityValue(c, criteria))) {
    return null;
  }
  const key = `update|${names(set)}|${names(where)}`;
  const sql = statement(metadata, key, () => updateSql(metadata, set, where));
  const params = [
    ...parameters(metadata, set, patch),
    ...where.map((c) => criteria[c.propertyName]),
  ];
  const result: unknown = await repo.query(sql, params);
  // The PostgreSQL driver answers an UPDATE with [rows, affected rows].
  const affected = Array.isArray(result) ? (result[1] as unknown) : undefined;
  return { affected: typeof affected === 'number' ? affected : undefined };
}

function plainEntity<T extends ObjectLiteral>(repo: Repository<T>): EntityMetadata | null {
  const metadata = (repo as Partial<Repository<T>>).metadata;
  if (!metadata?.columns) return null;
  const { connection } = metadata;
  const plain =
    connection.driver.options.type === 'postgres' &&
    !metadata.versionColumn &&
    !metadata.updateDateColumn &&
    !metadata.discriminatorColumn &&
    metadata.listeners.length === 0 &&
    connection.subscribers.length === 0;
  return plain ? metadata : null;
}

/**
 * The columns `row` gives a value to, in the order of the entity. Null when
 * the row is empty, names something that is not a plain column, or holds a
 * value TypeORM would not send as a parameter.
 */
function plainColumns(
  metadata: EntityMetadata,
  row: Row,
  writable?: ColumnFlag,
): ColumnMetadata[] | null {
  let given = 0;
  for (const key in row) if (row[key] !== undefined) given++;
  const columns = metadata.columns.filter((column) => row[column.propertyName] !== undefined);
  if (columns.length === 0 || columns.length !== given) return null;
  const plain = columns.every(
    (column) =>
      !column.embeddedMetadata &&
      !column.relationMetadata &&
      !column.isVirtual &&
      (!writable || column[writable]) &&
      typeof row[column.propertyName] !== 'function',
  );
  return plain ? columns : null;
}

function isEqualityValue(column: ColumnMetadata, criteria: Row): boolean {
  const value = criteria[column.propertyName];
  const scalar = typeof value === 'string' || typeof value === 'number';
  return scalar && !column.transformer;
}

function parameters(metadata: EntityMetadata, columns: ColumnMetadata[], row: Row): unknown[] {
  const { driver } = metadata.connection;
  return columns.map((column) => driver.preparePersistentValue(row[column.propertyName], column));
}

function statement(metadata: EntityMetadata, key: string, build: () => string): string {
  let known = statements.get(metadata);
  if (!known) statements.set(metadata, (known = new Map()));
  let sql = known.get(key);
  if (sql === undefined) {
    if (known.size >= STATEMENTS_MAX) known.clear();
    known.set(key, (sql = build()));
  }
  return sql;
}

function insertSql(
  metadata: EntityMetadata,
  columns: ColumnMetadata[],
  conflict: InsertConflict | undefined,
): string {
  const quote = quoter(metadata);
  const list = columns.map((column) => quote(column.databaseName)).join(', ');
  const params = columns.map((_, i) => `$${i + 1}`).join(', ');
  return `INSERT INTO ${tableName(metadata)} (${list}) VALUES (${params})${conflictSql(quote, conflict)}`;
}

function conflictSql(quote: (name: string) => string, conflict?: InsertConflict): string {
  if (!conflict) return '';
  if (conflict === 'ignore') return ' ON CONFLICT DO NOTHING';
  const set = conflict.update.map((c) => `${quote(c)} = EXCLUDED.${quote(c)}`).join(', ');
  return ` ON CONFLICT (${conflict.target.map(quote).join(', ')}) DO UPDATE SET ${set}`;
}

function updateSql(
  metadata: EntityMetadata,
  set: ColumnMetadata[],
  where: ColumnMetadata[],
): string {
  const quote = quoter(metadata);
  const assignments = set.map((c, i) => `${quote(c.databaseName)} = $${i + 1}`).join(', ');
  const conditions = where
    .map((c, i) => `${quote(c.databaseName)} = $${set.length + i + 1}`)
    .join(' AND ');
  return `UPDATE ${tableName(metadata)} SET ${assignments} WHERE ${conditions}`;
}

function quoter(metadata: EntityMetadata): (name: string) => string {
  const { driver } = metadata.connection;
  return (name) => driver.escape(name);
}

function tableName(metadata: EntityMetadata): string {
  return metadata.tablePath.split('.').map(quoter(metadata)).join('.');
}

function names(columns: ColumnMetadata[]): string {
  return columns.map((column) => column.databaseName).join(',');
}

function conflictKey(conflict?: InsertConflict): string {
  if (!conflict || conflict === 'ignore') return conflict ?? '';
  return `${conflict.target.join(',')}>${conflict.update.join(',')}`;
}
