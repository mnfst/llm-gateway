import { Column, Entity, JoinColumn, ManyToOne, PrimaryColumn } from 'typeorm';
import type { Relation } from 'typeorm';
import { Agent } from './agent.entity';
import { McpServerConnection } from './mcp-server.entity';

/**
 * What one key may do with one MCP server. No row means the server is off for
 * the key. A row that is turned off keeps its tool list, so turning the server
 * on again never gives the key more tools than before.
 */
@Entity('agent_mcp_servers')
export class AgentMcpServerAccess {
  @PrimaryColumn('varchar')
  agent_id!: string;

  @ManyToOne(() => Agent, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'agent_id' })
  agent!: Relation<Agent>;

  @PrimaryColumn('varchar')
  mcp_server_id!: string;

  @ManyToOne(() => McpServerConnection, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'mcp_server_id' })
  server!: Relation<McpServerConnection>;

  @Column('boolean', { default: true })
  enabled!: boolean;

  /** Upstream tool names the key may call. Null means all of them. */
  @Column('jsonb', { nullable: true })
  allowed_tools!: string[] | null;
}
