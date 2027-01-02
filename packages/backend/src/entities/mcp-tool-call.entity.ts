import { Column, Entity, Index, PrimaryColumn } from 'typeorm';
import type { McpToolCallStatus } from 'manifest-shared';

/**
 * One tool call a key made through `/v1/mcp`. Separate from the LLM ledger
 * (`requests`, `agent_messages`). Arguments and results are never stored.
 */
@Entity('mcp_tool_calls')
@Index('IDX_mcp_tool_calls_tenant', ['tenant_id', 'timestamp', 'id'])
@Index('IDX_mcp_tool_calls_agent', ['agent_id', 'timestamp', 'id'])
@Index('IDX_mcp_tool_calls_server', ['tenant_id', 'mcp_server_id', 'timestamp', 'id'])
export class McpToolCall {
  @PrimaryColumn('varchar')
  id!: string;

  @Column('varchar')
  tenant_id!: string;

  @Column('varchar')
  agent_id!: string;

  /** Null when the call named no server of the tenant. Kept once the server is deleted. */
  @Column('varchar', { nullable: true })
  mcp_server_id!: string | null;

  /** Slug in the tool name the agent called. Outlives the server. */
  @Column('varchar')
  server_slug!: string;

  @Column('varchar')
  tool!: string;

  @Column('varchar')
  status!: McpToolCallStatus;

  @Column('text', { nullable: true })
  error!: string | null;

  @Column('integer')
  duration_ms!: number;

  @Column('timestamptz', { default: () => 'NOW()' })
  timestamp!: Date;
}
