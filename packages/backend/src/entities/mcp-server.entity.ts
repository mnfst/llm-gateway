import { Column, Entity, PrimaryColumn, Unique } from 'typeorm';
import type { McpServerAuthType, McpSkippedTool } from 'manifest-shared';

/** A tool definition exactly as the upstream server published it. */
export type StoredMcpTool = { name: string } & Record<string, unknown>;

/** An MCP server a tenant connected. Keys reach it through `agent_mcp_servers`. */
@Entity('mcp_servers')
@Unique('UQ_mcp_servers_tenant_slug', ['tenant_id', 'slug'])
export class McpServerConnection {
  @PrimaryColumn('varchar')
  id!: string;

  @Column('varchar')
  tenant_id!: string;

  /** First part of the name of every tool of this server. */
  @Column('varchar', { length: 32 })
  slug!: string;

  @Column('varchar')
  name!: string;

  @Column('text')
  url!: string;

  @Column('varchar', { default: 'none' })
  auth_type!: McpServerAuthType;

  /** Encrypted JSON map of the headers sent upstream. Never leaves the backend. */
  @Column('text', { nullable: true })
  credentials_encrypted!: string | null;

  /** Names of those headers, readable without decrypting. */
  @Column('jsonb', { default: [] })
  header_names!: string[];

  /** The server's tools, or null until they were read once. */
  @Column('jsonb', { nullable: true })
  tools!: StoredMcpTool[] | null;

  /** Entries of the upstream list that are not valid tool definitions. */
  @Column('jsonb', { default: [] })
  invalid_tools!: McpSkippedTool[];

  /**
   * Protocol generation the server spoke when its tools were read: `legacy`
   * starts with `initialize`, `modern` (2026-07-28) does not.
   */
  @Column('varchar', { nullable: true })
  protocol_era!: 'legacy' | 'modern' | null;

  @Column('timestamptz', { nullable: true })
  tools_read_at!: Date | null;

  /** Last time a read started. Claims the background refresh across replicas. */
  @Column('timestamptz', { nullable: true })
  refresh_attempted_at!: Date | null;

  @Column('text', { nullable: true })
  last_error!: string | null;

  @Column('timestamptz', { default: () => 'NOW()' })
  created_at!: Date;
}
