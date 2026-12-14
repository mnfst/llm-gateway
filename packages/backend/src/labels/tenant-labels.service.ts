import { Injectable, Logger } from '@nestjs/common';
import { DataSource, EntityManager } from 'typeorm';
import type { Labels } from 'manifest-shared';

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
  values: LabelValueSummary[];
}

interface LabelRow {
  name: string;
  value: string;
  key_count: number | string;
  last_seen_at: Date | string | null;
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
   * Upsert every pair. An existing row's last_seen_at moves only when it is
   * more than an hour old, so a busy pair costs no write amplification.
   */
  async upsert(tenantId: string, labels: Labels, manager?: EntityManager): Promise<void> {
    const pairs = Object.entries(labels);
    if (pairs.length === 0) return;
    const params: string[] = [tenantId];
    const rows = pairs.map(([name, value]) => {
      params.push(name, value);
      return `($1, $${params.length - 1}, $${params.length})`;
    });
    await (manager ?? this.dataSource).query(
      `INSERT INTO "tenant_labels" ("tenant_id", "name", "value") VALUES ${rows.join(', ')}
       ON CONFLICT ("tenant_id", "name", "value") DO UPDATE SET "last_seen_at" = now()
       WHERE "tenant_labels"."last_seen_at" < now() - interval '1 hour'`,
      params,
    );
  }

  /**
   * Fire-and-forget upsert for the proxy. Pairs this process wrote in the last
   * ten minutes are skipped. A failure is logged and never reaches the caller.
   */
  touch(tenantId: string, labels: Labels): void {
    const now = Date.now();
    const fresh: Labels = {};
    for (const [name, value] of Object.entries(labels)) {
      const key = `${tenantId}\u0000${name}\u0000${value}`;
      const writtenAt = this.touched.get(key);
      if (writtenAt !== undefined && now - writtenAt < TOUCH_MEMO_TTL_MS) continue;
      fresh[name] = value;
    }
    if (Object.keys(fresh).length === 0) return;
    this.upsert(tenantId, fresh)
      .then(() => {
        for (const [name, value] of Object.entries(fresh)) {
          this.remember(`${tenantId}\u0000${name}\u0000${value}`, now);
        }
      })
      .catch((err: unknown) =>
        this.logger.warn(
          `Failed to record tenant labels: ${err instanceof Error ? err.message : String(err)}`,
        ),
      );
  }

  /** Every name the tenant used, with its values, the keys that carry each, and when it was last seen. */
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
       )
       SELECT COALESCE(t."name", k.name) AS name,
              COALESCE(t."value", k.value) AS value,
              COALESCE(k.key_count, 0) AS key_count,
              t."last_seen_at" AS last_seen_at
       FROM (SELECT "name", "value", "last_seen_at" FROM "tenant_labels" WHERE "tenant_id" = $1) t
       FULL OUTER JOIN key_pairs k ON k.name = t."name" AND k.value = t."value"
       ORDER BY 1, 2`,
      [tenantId],
    );
    const byName = new Map<string, LabelValueSummary[]>();
    for (const row of rows) {
      const values = byName.get(row.name) ?? [];
      values.push({
        value: row.value,
        key_count: Number(row.key_count),
        last_seen_at: toIso(row.last_seen_at),
      });
      byName.set(row.name, values);
    }
    return [...byName.entries()].map(([name, values]) => ({ name, values }));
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
