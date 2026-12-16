import { Injectable, Logger } from '@nestjs/common';
import { DataSource, EntityManager } from 'typeorm';
import { MAX_LISTED_LABEL_VALUES, type Labels } from 'manifest-shared';

/** A pair written within this window is not written again by `touch`. */
const TOUCH_MEMO_TTL_MS = 10 * 60 * 1000;
/** Ceiling on remembered pairs; the oldest is dropped first. */
const TOUCH_MEMO_MAX_ENTRIES = 50_000;

export interface LabelValueSummary {
  value: string;
  /** Live keys (Playground excluded) that carry this pair. */
  key_count: number;
  /** Last time a request or a key write used the pair; null when only a key carries it. */
  last_seen_at: string | null;
}

export interface LabelSummary {
  name: string;
  /** How many values the name has in total; `values` lists at most 100 of them. */
  value_count: number;
  /** The most recently seen values first. */
  values: LabelValueSummary[];
}

/** A live key that carries a label pair, as the label page lists it. */
export interface LabelPairKey {
  agent_name: string;
  display_name: string | null;
  labels: Labels;
}

/** One label value, as GET /api/v1/labels/:name/:value returns it. */
export interface LabelPairDetail {
  name: string;
  value: string;
  /** Live keys (Playground excluded) that carry the pair. */
  key_count: number;
  keys: LabelPairKey[];
  /** First and last time a request or a key write used the pair; null when only a key carries it. */
  first_seen_at: string | null;
  last_seen_at: string | null;
  /**
   * True only when request headers alone ever carried the pair: no key, live,
   * deleted or Playground, carries it now and none was recorded with it
   * (LEAD-D23). False when a key carries it, did, or that is unknown.
   */
  header_only: boolean;
}

interface PairKeyRow {
  agent_name: string;
  display_name: string | null;
  labels: Labels | null;
}

interface SeenRow {
  first_seen_at: Date | string | null;
  last_seen_at: Date | string | null;
  key_carried?: boolean | null;
}

interface LabelRow {
  name: string;
  value: string;
  key_count: number | string;
  last_seen_at: Date | string | null;
  value_count: number | string;
}

/**
 * Sort order of label pairs for every tenant_labels write: name, then value.
 * A label map holds each name once, so the name alone decides the order.
 */
function comparePairs([nameA]: [string, string], [nameB]: [string, string]): number {
  return nameA < nameB ? -1 : 1;
}

function errorText(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

/** SQLSTATE classes of a lost or refused connection: 08 connection exception, 53 insufficient resources, 57P operator intervention. */
const CONNECTION_SQLSTATE = /^(08|53|57P)/;
/** What pg and its pool throw when no connection could be used. */
const CONNECTION_MESSAGE =
  /timeout exceeded when trying to connect|connection terminated|connection error|cannot use a pool after calling end|ECONNREFUSED|ECONNRESET|ETIMEDOUT/i;

/**
 * True when the database or its pool could not serve the query at all, rather
 * than refusing the data. Retrying pair by pair then only asks a saturated
 * pool or a down database for more connections.
 */
export function isConnectionError(err: unknown): boolean {
  if (typeof err !== 'object' || err === null) return false;
  const withCode = err as { code?: unknown; driverError?: { code?: unknown } };
  const code = withCode.code ?? withCode.driverError?.code;
  if (typeof code === 'string') {
    // A five-character SQLSTATE says which side failed; a Node errno (ECONNREFUSED…) is always the link.
    if (/^[0-9A-Z]{5}$/.test(code)) return CONNECTION_SQLSTATE.test(code);
    if (code.startsWith('E')) return true;
  }
  return err instanceof Error && CONNECTION_MESSAGE.test(err.message);
}

function toIso(value: Date | string | null): string | null {
  if (value === null) return null;
  return value instanceof Date ? value.toISOString() : String(value);
}

/**
 * Remembers every label pair a tenant uses, on a key or in a request header,
 * in `tenant_labels`. GET /api/v1/labels reads it with the keys' labels.
 */
@Injectable()
export class TenantLabelsService {
  private readonly logger = new Logger(TenantLabelsService.name);
  private readonly touched = new Map<string, number>();

  constructor(private readonly dataSource: DataSource) {}

  /**
   * Upsert every pair, sorted by name then value. An existing row's last_seen_at moves only when it is
   * more than an hour old, so a busy pair costs no write amplification. `keyCarried` says whether a
   * key write (true) or a request (false) used the pairs: once a key carried a pair, the row stays
   * key_carried, and a key write marks it at once whatever its age (LEAD-D23).
   */
  async upsert(
    tenantId: string,
    labels: Labels,
    manager?: EntityManager,
    keyCarried = true,
  ): Promise<void> {
    // One global order (name, then value) for every writer: the PATCH and bulk
    // transactions and the proxy's touch take the row locks in the same order,
    // so two writers of the same new pairs can never deadlock.
    const pairs = Object.entries(labels).sort(comparePairs);
    if (pairs.length === 0) return;
    const params: Array<string | boolean> = [tenantId, keyCarried];
    const rows = pairs.map(([name, value]) => {
      params.push(name, value);
      return `($1, $${params.length - 1}, $${params.length}, $2::boolean)`;
    });
    await (manager ?? this.dataSource).query(
      `INSERT INTO "tenant_labels" ("tenant_id", "name", "value", "key_carried") VALUES ${rows.join(', ')}
       ON CONFLICT ("tenant_id", "name", "value") DO UPDATE SET "last_seen_at" = now(),
         "key_carried" = "tenant_labels"."key_carried" OR EXCLUDED."key_carried"
       WHERE "tenant_labels"."last_seen_at" < now() - interval '1 hour'
          OR (EXCLUDED."key_carried" AND "tenant_labels"."key_carried" IS NOT TRUE)`,
      params,
    );
  }

  /**
   * Fire-and-forget upsert for the proxy. Pairs this process wrote, or is
   * writing, in the last ten minutes are skipped: a pair is marked before its
   * upsert starts, so concurrent requests carrying it write it once. A failed
   * write drops the mark, so the next request tries again. A failure is logged
   * and never reaches the caller.
   */
  touch(tenantId: string, labels: Labels): void {
    const now = Date.now();
    const fresh: Array<{ name: string; value: string; key: string }> = [];
    for (const [name, value] of Object.entries(labels)) {
      const key = `${tenantId}\u0000${name}\u0000${value}`;
      const markedAt = this.touched.get(key);
      if (markedAt !== undefined && now - markedAt < TOUCH_MEMO_TTL_MS) continue;
      fresh.push({ name, value, key });
    }
    if (fresh.length === 0) return;
    for (const pair of fresh) this.remember(pair.key, now);
    const forget = (key: string): void => {
      if (this.touched.get(key) === now) this.touched.delete(key);
    };
    const asLabels = Object.fromEntries(fresh.map((pair) => [pair.name, pair.value]));
    this.upsert(tenantId, asLabels, undefined, false).catch(async (err: unknown) => {
      this.logger.warn(`Failed to record tenant labels: ${errorText(err)}`);
      if (fresh.length === 1 || isConnectionError(err)) {
        // A lone pair has nothing left to split, and a connection error would only
        // fail again on a busy pool: forget every pair, so a later request writes them.
        for (const pair of fresh) forget(pair.key);
        return;
      }
      // A data error: one bad pair must not drop the others. Write them one at a
      // time, so the retry holds one pool connection, and forget only the pairs
      // that still fail, so a later request retries them.
      for (const pair of fresh) {
        try {
          await this.upsert(tenantId, { [pair.name]: pair.value }, undefined, false);
        } catch (pairErr: unknown) {
          forget(pair.key);
          this.logger.warn(`Failed to record tenant label "${pair.name}": ${errorText(pairErr)}`);
        }
      }
    });
  }

  /**
   * Every name the tenant used, with its values, the keys that carry each, and
   * when each was last seen. A name lists at most MAX_LISTED_LABEL_VALUES
   * values, the most recently seen first, and `value_count` says how many it
   * has in total (LEAD-D8). Names come in alphabetical order.
   */
  async list(tenantId: string | null): Promise<LabelSummary[]> {
    if (!tenantId) return [];
    const rows: LabelRow[] = await this.dataSource.query(
      `WITH key_pairs AS (
         SELECT kv.key AS name, kv.value AS value, COUNT(*)::int AS key_count
         FROM "agents" a, jsonb_each_text(a."labels") kv
         WHERE a."tenant_id" = $1
           AND a."deleted_at" IS NULL
           AND a."is_playground" = false
           AND a."labels" <> '{}'::jsonb
         GROUP BY kv.key, kv.value
       ),
       pairs AS (
         SELECT COALESCE(t."name", k.name) AS name,
                COALESCE(t."value", k.value) AS value,
                COALESCE(k.key_count, 0) AS key_count,
                t."last_seen_at" AS last_seen_at
         FROM (SELECT "name", "value", "last_seen_at" FROM "tenant_labels" WHERE "tenant_id" = $1) t
         FULL OUTER JOIN key_pairs k ON k.name = t."name" AND k.value = t."value"
       ),
       ranked AS (
         SELECT name, value, key_count, last_seen_at,
                ROW_NUMBER() OVER (
                  PARTITION BY name ORDER BY last_seen_at DESC NULLS LAST, value
                ) AS rank,
                COUNT(*) OVER (PARTITION BY name)::int AS value_count
         FROM pairs
       )
       SELECT name, value, key_count, last_seen_at, value_count
       FROM ranked
       WHERE rank <= $2
       ORDER BY name, rank`,
      [tenantId, MAX_LISTED_LABEL_VALUES],
    );
    const byName = new Map<string, LabelSummary>();
    for (const row of rows) {
      const summary = byName.get(row.name) ?? {
        name: row.name,
        value_count: Number(row.value_count),
        values: [],
      };
      summary.values.push({
        value: row.value,
        key_count: Number(row.key_count),
        last_seen_at: toIso(row.last_seen_at),
      });
      byName.set(row.name, summary);
    }
    return [...byName.values()];
  }

  /**
   * One label value: the live keys that carry it and when it was first and last
   * seen. Null when no key carries the pair and no request or key write ever
   * used it. A pair missing from tenant_labels (its fire-and-forget write after
   * a request failed or has not landed yet) still exists when a request
   * carried it: its dates then come from those requests.
   */
  async getPair(
    tenantId: string | null,
    labelName: string,
    labelValue: string,
  ): Promise<LabelPairDetail | null> {
    if (!tenantId) return null;
    const labelPair = JSON.stringify({ [labelName]: labelValue });
    const keyRows: PairKeyRow[] = await this.dataSource.query(
      `SELECT a."name" AS agent_name, a."display_name" AS display_name, a."labels" AS labels
       FROM "agents" a
       WHERE a."tenant_id" = $1
         AND a."deleted_at" IS NULL
         AND a."is_playground" = false
         AND a."labels" @> $2::jsonb
       ORDER BY a."name"`,
      [tenantId, labelPair],
    );
    const seenRows: SeenRow[] = await this.dataSource.query(
      `SELECT "first_seen_at", "last_seen_at", "key_carried" FROM "tenant_labels"
       WHERE "tenant_id" = $1 AND "name" = $2 AND "value" = $3`,
      [tenantId, labelName, labelValue],
    );
    let seen: SeenRow | undefined = seenRows[0];
    // A header source is claimed only when it is known (LEAD-D23): the row says
    // no key was ever recorded with the pair, and no key holds it now, whether
    // live, deleted or Playground.
    let headerOnly = false;
    if (keyRows.length === 0 && seen?.key_carried === false) {
      const anyKeyRows: Array<{ found: boolean }> = await this.dataSource.query(
        `SELECT EXISTS (
           SELECT 1 FROM "agents" a WHERE a."tenant_id" = $1 AND a."labels" @> $2::jsonb
         ) AS found`,
        [tenantId, labelPair],
      );
      headerOnly = anyKeyRows[0]?.found === false;
    }
    if (!seen && keyRows.length === 0) {
      const requestRows: SeenRow[] = await this.dataSource.query(
        `SELECT MIN(r."timestamp") AS first_seen_at, MAX(r."timestamp") AS last_seen_at
         FROM "requests" r
         WHERE r."tenant_id" = $1
           AND r."labels" @> $2::jsonb
           AND r."labels" <> '{}'::jsonb`,
        [tenantId, labelPair],
      );
      seen = requestRows[0];
      if (!seen || seen.last_seen_at === null) return null;
    }
    return {
      name: labelName,
      value: labelValue,
      key_count: keyRows.length,
      keys: keyRows.map((row) => ({
        agent_name: row.agent_name,
        display_name: row.display_name,
        labels: row.labels ?? {},
      })),
      first_seen_at: toIso(seen?.first_seen_at ?? null),
      last_seen_at: toIso(seen?.last_seen_at ?? null),
      header_only: headerOnly,
    };
  }

  private remember(key: string, at: number): void {
    this.touched.delete(key);
    while (this.touched.size >= TOUCH_MEMO_MAX_ENTRIES) {
      const oldest = this.touched.keys().next().value as string;
      this.touched.delete(oldest);
    }
    this.touched.set(key, at);
  }
}
