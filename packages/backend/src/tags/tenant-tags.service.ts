import { Injectable, Logger } from '@nestjs/common';
import { DataSource, EntityManager } from 'typeorm';
import { MAX_LISTED_TAG_VALUES, type Tags } from 'manifest-shared';
import { sqlNow } from '../common/utils/postgres-sql';

export interface TagValueSummary {
  value: string;
  /** Live keys (Playground excluded) that carry this pair. */
  key_count: number;
  /** Last time a key was given the pair; null when no write recorded it. */
  last_seen_at: string | null;
}

export interface TagSummary {
  name: string;
  /** How many values the name has in total; `values` lists at most 100 of them. */
  value_count: number;
  /** The most recently seen values first. */
  values: TagValueSummary[];
}

/** A live key that carries a tag pair, as the tag page lists it. */
export interface TagPairKey {
  agent_name: string;
  display_name: string | null;
  tags: Tags;
}

/** One tag value, as GET /api/v1/tags/:name/:value returns it. */
export interface TagPairDetail {
  name: string;
  value: string;
  /** Live keys (Playground excluded) that carry the pair. */
  key_count: number;
  keys: TagPairKey[];
  /** First and last time a key was given the pair; null when no write recorded it. */
  first_seen_at: string | null;
  last_seen_at: string | null;
}

interface PairKeyRow {
  agent_name: string;
  display_name: string | null;
  tags: Tags | null;
}

interface SeenRow {
  first_seen_at: Date | string | null;
  last_seen_at: Date | string | null;
}

interface TagRow {
  name: string;
  value: string;
  key_count: number | string;
  last_seen_at: Date | string | null;
  value_count: number | string;
}

/**
 * Sort order of tag pairs for every tenant_tags write. A tag map holds each
 * name once, so the name alone decides the order.
 */
function comparePairs([nameA]: [string, string], [nameB]: [string, string]): number {
  return nameA < nameB ? -1 : 1;
}

/** How many pairs one forgetUnused statement checks. */
const FORGET_CHUNK = 200;

/**
 * Deletes the listed pairs ($2 names, $3 values) of tenant $1 that nothing
 * uses any more: no live, non-Playground key carries it, no tag limit targets
 * it, and no request carried it (its history must stay reachable). The
 * requests check uses the partial GIN index on requests.tags.
 */
const FORGET_UNUSED_SQL = `DELETE FROM "tenant_tags" t
  USING unnest($2::text[], $3::text[]) AS p(name, value)
  WHERE t."tenant_id" = $1 AND t."name" = p.name AND t."value" = p.value
    AND NOT EXISTS (SELECT 1 FROM "agents" a
                    WHERE a."tenant_id" = $1 AND a."deleted_at" IS NULL AND a."is_playground" = false
                      AND a."tags" @> jsonb_build_object(p.name, p.value))
    AND NOT EXISTS (SELECT 1 FROM "notification_rules" nr
                    WHERE nr."tenant_id" = $1 AND nr."target_type" = 'tag'
                      AND nr."tag_name" = p.name AND nr."tag_value" = p.value)
    AND NOT EXISTS (SELECT 1 FROM "requests" r
                    WHERE r."tenant_id" = $1 AND r."tags" <> '{}'::jsonb
                      AND r."tags" @> jsonb_build_object(p.name, p.value))`;

function toIso(value: Date | string | null): string | null {
  if (value === null) return null;
  return value instanceof Date ? value.toISOString() : String(value);
}

/**
 * Remembers the tag pairs of a tenant, in `tenant_tags`, for the tag list,
 * the suggestions and the tag pages. A pair is remembered while a live key
 * carries it, a request carried it, or a tag limit targets it; once none
 * holds, the write that dropped it forgets it (forgetUnused). GET
 * /api/v1/tags reads it with the keys' tags. Every upsert runs inside the key
 * write's own transaction.
 */
@Injectable()
export class TenantTagsService {
  private readonly logger = new Logger(TenantTagsService.name);

  constructor(private readonly dataSource: DataSource) {}

  /**
   * Forgets the given pairs that nothing uses any more (see
   * FORGET_UNUSED_SQL). Pairs are deduplicated and checked 200 at a time.
   */
  async forgetUnused(tenantId: string, pairs: Array<[string, string]>): Promise<void> {
    const unique = [...new Map(pairs.map((pair) => [JSON.stringify(pair), pair])).values()];
    for (let start = 0; start < unique.length; start += FORGET_CHUNK) {
      const chunk = unique.slice(start, start + FORGET_CHUNK);
      await this.dataSource.query(FORGET_UNUSED_SQL, [
        tenantId,
        chunk.map(([name]) => name),
        chunk.map(([, value]) => value),
      ]);
    }
  }

  /**
   * forgetUnused for a write that has already committed: a failure is logged,
   * never thrown, because the write succeeded and a pair left behind is
   * harmless. Run outside the write transaction: the requests check can take
   * a few hundred milliseconds on a busy pair. A request in flight when its
   * key drops a pair may be recorded with the pair after it was forgotten;
   * its page still answers (getPair falls back to the requests), and it is
   * listed again once a key carries it.
   */
  async forgetUnusedAfterWrite(tenantId: string, pairs: Array<[string, string]>): Promise<void> {
    if (pairs.length === 0) return;
    try {
      await this.forgetUnused(tenantId, pairs);
    } catch (error) {
      this.logger.warn(`Could not forget unused tag pairs: ${(error as Error).message}`);
    }
  }

  /**
   * Upsert every pair, sorted by name. An existing row's last_seen_at moves only when it is
   * more than an hour old, so a busy pair costs no write amplification.
   */
  async upsert(tenantId: string, tags: Tags, manager?: EntityManager): Promise<void> {
    await this.upsertPairs(tenantId, Object.entries(tags), manager);
  }

  private async upsertPairs(
    tenantId: string,
    unsorted: Array<[string, string]>,
    manager?: EntityManager,
  ): Promise<void> {
    // One global order (by name) for every writer: the PATCH and bulk
    // transactions take the row locks in the same order, so two writers of the
    // same new pairs can never deadlock.
    const pairs = [...unsorted].sort(comparePairs);
    if (pairs.length === 0) return;
    // Stamped with the Node clock, like every stored timestamp (sqlNow), not the
    // database session's now(): the pg driver reads them back in Node's timezone.
    const params: string[] = [tenantId, sqlNow()];
    const rows = pairs.map(([name, value]) => {
      params.push(name, value);
      return `($1, $${params.length - 1}, $${params.length}, $2::timestamp, $2::timestamp)`;
    });
    await (manager ?? this.dataSource).query(
      `INSERT INTO "tenant_tags" ("tenant_id", "name", "value", "first_seen_at", "last_seen_at")
       VALUES ${rows.join(', ')}
       ON CONFLICT ("tenant_id", "name", "value") DO UPDATE SET "last_seen_at" = $2::timestamp
       WHERE "tenant_tags"."last_seen_at" < $2::timestamp - interval '1 hour'`,
      params,
    );
  }

  /**
   * Every name the tenant used, with its values, the keys that carry each, and
   * when each was last seen. A name lists at most MAX_LISTED_TAG_VALUES
   * values, the most recently seen first, and `value_count` says how many it
   * has in total (LEAD-D8). Names come in alphabetical order.
   */
  async list(tenantId: string | null): Promise<TagSummary[]> {
    if (!tenantId) return [];
    const rows: TagRow[] = await this.dataSource.query(
      `WITH key_pairs AS (
         SELECT kv.key AS name, kv.value AS value, COUNT(*)::int AS key_count
         FROM "agents" a, jsonb_each_text(a."tags") kv
         WHERE a."tenant_id" = $1
           AND a."deleted_at" IS NULL
           AND a."is_playground" = false
           AND a."tags" <> '{}'::jsonb
         GROUP BY kv.key, kv.value
       ),
       pairs AS (
         SELECT COALESCE(t."name", k.name) AS name,
                COALESCE(t."value", k.value) AS value,
                COALESCE(k.key_count, 0) AS key_count,
                t."last_seen_at" AS last_seen_at
         FROM (SELECT "name", "value", "last_seen_at" FROM "tenant_tags" WHERE "tenant_id" = $1) t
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
      [tenantId, MAX_LISTED_TAG_VALUES],
    );
    const byName = new Map<string, TagSummary>();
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
   * One tag value: the live keys that carry it and when it was first and last
   * given to a key. Null when no key carries the pair and none ever did. A
   * pair missing from tenant_tags (written before the table existed) still
   * exists when a request carried it: its dates then come from those requests.
   */
  async getPair(
    tenantId: string | null,
    tagName: string,
    tagValue: string,
  ): Promise<TagPairDetail | null> {
    if (!tenantId) return null;
    const tagPair = JSON.stringify({ [tagName]: tagValue });
    const keyRows: PairKeyRow[] = await this.dataSource.query(
      `SELECT a."name" AS agent_name, a."display_name" AS display_name, a."tags" AS tags
       FROM "agents" a
       WHERE a."tenant_id" = $1
         AND a."deleted_at" IS NULL
         AND a."is_playground" = false
         AND a."tags" @> $2::jsonb
       ORDER BY a."name"`,
      [tenantId, tagPair],
    );
    // Read after the keys, not in parallel: a key and its `tenant_tags` row are
    // written in one transaction, so a later read always sees the row of a key
    // the first read returned.
    const seenRows: SeenRow[] = await this.dataSource.query(
      `SELECT "first_seen_at", "last_seen_at" FROM "tenant_tags"
       WHERE "tenant_id" = $1 AND "name" = $2 AND "value" = $3`,
      [tenantId, tagName, tagValue],
    );
    let seen: SeenRow | undefined = seenRows[0];
    if (!seen && keyRows.length === 0) {
      const requestRows: SeenRow[] = await this.dataSource.query(
        `SELECT MIN(r."timestamp") AS first_seen_at, MAX(r."timestamp") AS last_seen_at
         FROM "requests" r
         WHERE r."tenant_id" = $1
           AND r."tags" @> $2::jsonb
           AND r."tags" <> '{}'::jsonb`,
        [tenantId, tagPair],
      );
      seen = requestRows[0];
      if (!seen || seen.last_seen_at === null) return null;
    }
    return {
      name: tagName,
      value: tagValue,
      key_count: keyRows.length,
      keys: keyRows.map((row) => ({
        agent_name: row.agent_name,
        display_name: row.display_name,
        tags: row.tags ?? {},
      })),
      first_seen_at: toIso(seen?.first_seen_at ?? null),
      last_seen_at: toIso(seen?.last_seen_at ?? null),
    };
  }
}
