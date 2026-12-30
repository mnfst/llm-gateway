import { Column, Entity, Index, JoinColumn, ManyToOne, PrimaryColumn } from 'typeorm';
import type { Relation } from 'typeorm';
import type { WorkflowReviewStatus } from 'manifest-shared';
import { timestampDefault, timestampType } from '../common/utils/postgres-sql';
import { Agent } from './agent.entity';

/**
 * An answer a workflow step held back for a person. The answer is stored
 * encrypted, like a provider key, and deleted as soon as it is refused or has
 * waited too long (see WorkflowReviewRetentionService).
 */
@Entity('workflow_reviews')
@Index('IDX_workflow_reviews_tenant_status_created_at', ['tenant_id', 'status', 'created_at'])
@Index('IDX_workflow_reviews_agent', ['agent_id'])
@Index('IDX_workflow_reviews_created_at', ['created_at'])
export class WorkflowReview {
  @PrimaryColumn('varchar')
  id!: string;

  @Column('varchar')
  tenant_id!: string;

  @Column('varchar')
  agent_id!: string;

  @Column('varchar', { nullable: true })
  request_id!: string | null;

  /** The step that held the answer. */
  @Column('varchar')
  node_id!: string;

  @Column('varchar', { default: 'pending' })
  status!: WorkflowReviewStatus;

  /** `chat_completions`, `responses` or `messages`: how to read the answer. */
  @Column('varchar')
  api_mode!: string;

  /** The answer as the caller would have got it, encrypted. Null once deleted. */
  @Column('text', { nullable: true })
  answer_encrypted!: string | null;

  /** Length of the answer's text. */
  @Column('integer', { default: 0 })
  chars!: number;

  /** Who released the answer or kept it back. Audit only. */
  @Column('varchar', { nullable: true })
  decided_by_user_id!: string | null;

  @Column(timestampType(), { nullable: true })
  decided_at!: string | null;

  @Column(timestampType(), { default: timestampDefault() })
  created_at!: string;

  @ManyToOne(() => Agent, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'agent_id' })
  agent?: Relation<Agent>;
}
