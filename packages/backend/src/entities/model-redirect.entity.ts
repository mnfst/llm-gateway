import { Column, Entity, Index, JoinColumn, ManyToOne, PrimaryColumn } from 'typeorm';
import type { Relation } from 'typeorm';
import type { ModelRoute } from 'manifest-shared';
import { timestampDefault, timestampType } from '../common/utils/postgres-sql';
import { Agent } from './agent.entity';

/**
 * Sends the requests of one agent that name a replaced model to another one.
 * The name is written in the agent's own code, which Manifest cannot change.
 */
@Entity('model_redirects')
@Index(['agent_id', 'from_provider', 'from_model'], { unique: true })
@Index(['tenant_id'])
export class ModelRedirect {
  @PrimaryColumn('varchar')
  id!: string;

  @Column('varchar')
  tenant_id!: string;

  @Column('varchar')
  agent_id!: string;

  @ManyToOne(() => Agent, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'agent_id' })
  agent!: Relation<Agent>;

  /** Canonical provider id, lowercase. */
  @Column('varchar')
  from_provider!: string;

  @Column('varchar')
  from_model!: string;

  @Column('jsonb')
  to_route!: ModelRoute;

  @Column(timestampType(), { default: timestampDefault() })
  created_at!: string;
}
