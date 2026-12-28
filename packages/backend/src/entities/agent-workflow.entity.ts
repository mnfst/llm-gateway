import { Column, Entity, PrimaryColumn } from 'typeorm';
import type { WorkflowDefinition } from 'manifest-shared';
import { timestampDefault, timestampType } from '../common/utils/postgres-sql';

/**
 * Request workflow of one agent (proof of concept): the graph that picks the
 * model for each request when `enabled` is true. One row per agent; an agent
 * without a row, or with `enabled` false, keeps the regular routing.
 */
@Entity('agent_workflows')
export class AgentWorkflow {
  @PrimaryColumn('varchar')
  agent_id!: string;

  @Column('varchar')
  tenant_id!: string;

  @Column('boolean', { default: false })
  enabled!: boolean;

  @Column('jsonb')
  definition!: WorkflowDefinition;

  @Column(timestampType(), { default: timestampDefault() })
  created_at!: string;

  @Column(timestampType(), { default: timestampDefault() })
  updated_at!: string;
}
