import { ConflictException } from '@nestjs/common';
import type { EntityManager } from 'typeorm';
import type { WorkflowDefinition } from 'manifest-shared';
import { AgentWorkflow } from '../../entities/agent-workflow.entity';

/** The row of a key's saved workflow: how it is dated, and how it is written. */

/**
 * Timestamps are stored as UTC wall-clock in `timestamp without time zone`
 * columns, and the pg driver reads them back as local time. Undo that shift so
 * the API always returns the real instant, whatever the server's timezone.
 */
export function storedTimestampToIso(value: string | Date | null | undefined): string | null {
  if (value === null || value === undefined) return null;
  if (value instanceof Date) {
    return new Date(value.getTime() - value.getTimezoneOffset() * 60_000).toISOString();
  }
  const normalized = value.replace(' ', 'T');
  const date = new Date(/[zZ]|[+-]\d{2}:?\d{2}$/.test(normalized) ? normalized : `${normalized}Z`);
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
}

export const WORKFLOW_CHANGED =
  'This workflow was changed since you opened it. Reload it and apply your changes again.';

/**
 * One statement, so two first saves of a key never meet on its primary key.
 * $5 says whether the caller sent the `updated_at` it loaded ($6): the row is
 * then written only if it still carries it. A row someone else saved in
 * between, and a row of another tenant, are left alone and nothing comes back.
 */
const UPSERT_SQL = `
  INSERT INTO "agent_workflows"
    ("agent_id", "tenant_id", "definition", "created_at", "updated_at")
  VALUES ($1, $2, $3::jsonb, $4::timestamp, $4::timestamp)
  ON CONFLICT ("agent_id") DO UPDATE SET
    "definition" = EXCLUDED."definition",
    "updated_at" = EXCLUDED."updated_at"
  WHERE "agent_workflows"."tenant_id" = EXCLUDED."tenant_id"
    AND (NOT $5::boolean
      OR date_trunc('milliseconds', "agent_workflows"."updated_at") = $6::timestamp)
  RETURNING "agent_id"
`;

export interface WorkflowWrite {
  agentId: string;
  tenantId: string;
  definition: WorkflowDefinition;
  /** The date of the write, as an ISO instant: stored as UTC wall-clock. */
  now: string;
  /** The `updated_at` the caller loaded; null when it saw no saved workflow. Left out: the last save wins. */
  loadedAt?: string | null;
}

/**
 * Refuses a save over a workflow the caller did not load: someone else saved
 * one since. A caller that sent no `updated_at` is not checked.
 */
export async function assertNotChanged(manager: EntityManager, args: WorkflowWrite): Promise<void> {
  if (args.loadedAt === undefined) return;
  const existing = await manager
    .getRepository(AgentWorkflow)
    .findOne({ where: { agent_id: args.agentId, tenant_id: args.tenantId } });
  if (storedTimestampToIso(existing?.updated_at) !== args.loadedAt) {
    throw new ConflictException(WORKFLOW_CHANGED);
  }
}

/** Writes the row of a key's workflow. The statement checks `loadedAt` once more. */
export async function upsertWorkflow(manager: EntityManager, args: WorkflowWrite): Promise<void> {
  const written = await manager.query<unknown[]>(UPSERT_SQL, [
    args.agentId,
    args.tenantId,
    JSON.stringify(args.definition),
    args.now,
    args.loadedAt !== undefined,
    args.loadedAt ?? null,
  ]);
  // The row belongs to another tenant, or was saved between the read and this write.
  if (written.length === 0) throw new ConflictException(WORKFLOW_CHANGED);
}
