import { Column, Entity, JoinColumn, ManyToOne, PrimaryColumn } from 'typeorm';
import type { Relation } from 'typeorm';
import type { WorkflowDefinition } from 'manifest-shared';
import { timestampDefault, timestampType } from '../common/utils/postgres-sql';
import { Agent } from './agent.entity';

/**
 * Request workflow of one agent: the graph of steps its requests go through.
 * One row per agent, and a row always runs; an agent without a row is served
 * by its routing as it always was.
 */
@Entity('agent_workflows')
export class AgentWorkflow {
  @PrimaryColumn('varchar')
  agent_id!: string;

  @Column('varchar')
  tenant_id!: string;

  @Column('jsonb')
  definition!: WorkflowDefinition;

  @Column(timestampType(), { default: timestampDefault() })
  created_at!: string;

  @Column(timestampType(), { default: timestampDefault() })
  updated_at!: string;

  /** A deleted key keeps its row (keys are soft-deleted); it goes with the key's own row. */
  @ManyToOne(() => Agent, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'agent_id' })
  agent?: Relation<Agent>;
}
