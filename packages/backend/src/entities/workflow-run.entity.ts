import { Column, Entity, Index, JoinColumn, ManyToOne, PrimaryColumn } from 'typeorm';
import type { Relation } from 'typeorm';
import type { WorkflowRunResult } from 'manifest-shared';
import { timestampDefault, timestampType } from '../common/utils/postgres-sql';
import { Agent } from './agent.entity';

/**
 * The path one request took through an agent's workflow. Kept for a number
 * of days (see WorkflowRunRetentionService); it never stores the request's
 * messages, only which branch each step took.
 */
@Entity('workflow_runs')
@Index('IDX_workflow_runs_agent_created_at', ['agent_id', 'created_at'])
@Index('IDX_workflow_runs_request', ['request_id'])
@Index('IDX_workflow_runs_created_at', ['created_at'])
export class WorkflowRun {
  @PrimaryColumn('varchar')
  id!: string;

  @Column('varchar')
  tenant_id!: string;

  @Column('varchar')
  agent_id!: string;

  @Column('varchar', { nullable: true })
  request_id!: string | null;

  @Column('jsonb')
  result!: WorkflowRunResult;

  @Column(timestampType(), { default: timestampDefault() })
  created_at!: string;

  @ManyToOne(() => Agent, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'agent_id' })
  agent?: Relation<Agent>;
}
