import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { AgentMessage } from '../../entities/agent-message.entity';

export interface SeenHeader {
  key: string;
  count: number;
  top_values: string[];
  sdks: string[];
}

interface CachedEntry {
  data: SeenHeader[];
  expiresAt: number;
}

const TTL_MS = 5 * 60_000; // 5 minutes
const MAX_ENTRIES = 200;
const WINDOW_DAYS = 7;
const MAX_KEYS = 50;
const MAX_VALUES_PER_KEY = 3;
// Attempts with headers, newest first. Only a very busy agent has more in the
// window: below this, every one of them counts.
const MAX_ATTEMPTS_PER_AGENT = 20_000;

/**
 * The recorded headers of the window's attempts, tenant in $1 and agent name
 * in $2. No index leads to `agent_name` + time, so the agent's rows are reached
 * through its id: `(tenant_id, agent_id, timestamp)` reads the window only,
 * where the name alone read the agent's whole history. The LATERAL walks that
 * index newest first, once per agent that has or had the name (a deleted agent
 * keeps its attempts). Every row with `request_headers` has an `agent_id`.
 */
function attemptsSql(byAgent: boolean): string {
  const attempts = `
        SELECT at.request_headers, at.caller_attribution
        FROM agent_messages at
        WHERE at.tenant_id = $1
          AND at.request_headers IS NOT NULL
          AND at.timestamp > NOW() - INTERVAL '${WINDOW_DAYS} days'`;
  if (!byAgent) return attempts;
  return `
        SELECT recent.request_headers, recent.caller_attribution
        FROM agents a
        CROSS JOIN LATERAL (${attempts}
          AND at.agent_id = a.id
          AND at.agent_name = $2
        ORDER BY at.timestamp DESC
        LIMIT ${MAX_ATTEMPTS_PER_AGENT}) recent
        WHERE a.tenant_id = $1 AND a.name = $2`;
}

/**
 * Expands `request_headers` (stored as simple-json text) into (key, value)
 * rows and aggregates per key. The expanded rows are counted in one pass and
 * never kept: a busy agent has millions of them. `top_values` is ordered by
 * frequency.
 */
function seenHeadersSql(byAgent: boolean): string {
  return `
      WITH pairs AS (
        SELECT hdr.key, hdr.value, (msg.caller_attribution::json->>'sdk') AS sdk, COUNT(*) AS n
        FROM (${attemptsSql(byAgent)}
        ) msg,
             LATERAL jsonb_each_text(msg.request_headers::jsonb) AS hdr(key, value)
        GROUP BY 1, 2, 3
      ),
      ranked_values AS (
        SELECT key, value, SUM(n) AS freq,
               ROW_NUMBER() OVER (PARTITION BY key ORDER BY SUM(n) DESC, value ASC) AS rn
        FROM pairs
        GROUP BY key, value
      ),
      top_keys AS (
        SELECT key, SUM(freq)::int AS count,
               array_agg(value ORDER BY rn) FILTER (WHERE rn <= ${MAX_VALUES_PER_KEY}) AS top_values
        FROM ranked_values
        GROUP BY key
        ORDER BY count DESC, key
        LIMIT ${MAX_KEYS}
      )
      SELECT key, count, top_values,
             (SELECT array_remove(array_agg(DISTINCT p.sdk), NULL)
              FROM pairs p WHERE p.key = t.key) AS sdks
      FROM top_keys t
      ORDER BY count DESC, key
    `;
}

@Injectable()
export class SeenHeadersService {
  private readonly cache = new Map<string, CachedEntry>();

  constructor(
    @InjectRepository(AgentMessage)
    private readonly messageRepo: Repository<AgentMessage>,
  ) {}

  async getSeenHeaders(tenantId: string, agentName?: string): Promise<SeenHeader[]> {
    const cacheKey = `${tenantId}|${agentName ?? '*'}`;
    const cached = this.cache.get(cacheKey);
    if (cached && cached.expiresAt > Date.now()) return cached.data;

    const sql = seenHeadersSql(!!agentName);
    const params = agentName ? [tenantId, agentName] : [tenantId];

    type Row = { key: string; count: number; top_values: string[]; sdks: string[] | null };
    const rows = (await this.messageRepo.query(sql, params)) as Row[];

    const data: SeenHeader[] = rows.map((r) => ({
      key: r.key,
      count: r.count,
      top_values: r.top_values ?? [],
      sdks: r.sdks ?? [],
    }));

    this.putCache(cacheKey, data);
    return data;
  }

  private putCache(key: string, data: SeenHeader[]): void {
    if (this.cache.size >= MAX_ENTRIES && !this.cache.has(key)) {
      const firstKey = this.cache.keys().next().value;
      if (firstKey !== undefined) this.cache.delete(firstKey);
    }
    this.cache.set(key, { data, expiresAt: Date.now() + TTL_MS });
  }
}
