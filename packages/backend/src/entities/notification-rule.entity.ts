import { Entity, Column, PrimaryColumn, Index, Check } from 'typeorm';
import { timestampType, timestampDefault } from '../common/utils/postgres-sql';

export type NotificationRuleTargetType = 'agent' | 'label';

@Entity('notification_rules')
@Index(['tenant_id', 'agent_id'])
@Index(['tenant_id', 'agent_name'])
@Index('IDX_notification_rules_label', ['tenant_id', 'label_name', 'label_value'], {
  where: `"target_type" = 'label'`,
})
@Check(
  'CHK_notification_rules_target',
  `("target_type" = 'agent' AND "agent_id" IS NOT NULL AND "agent_name" IS NOT NULL AND "label_name" IS NULL AND "label_value" IS NULL) OR ("target_type" = 'label' AND "agent_id" IS NULL AND "agent_name" IS NULL AND "label_name" IS NOT NULL AND "label_value" IS NOT NULL)`,
)
export class NotificationRule {
  @PrimaryColumn('varchar')
  id!: string;

  @Column('varchar')
  tenant_id!: string;

  /** 'agent' limits one key; 'label' limits every request that carried one label pair (C6). */
  @Column('varchar', { length: 8, default: 'agent' })
  target_type!: NotificationRuleTargetType;

  /** Set for key rules, null for label rules. */
  @Column('varchar', { nullable: true })
  agent_id!: string | null;

  /** Set for key rules, null for label rules. */
  @Column('varchar', { nullable: true })
  agent_name!: string | null;

  /** Set for label rules, null for key rules. */
  @Column('varchar', { length: 40, nullable: true })
  label_name!: string | null;

  /** Set for label rules, null for key rules. */
  @Column('varchar', { length: 100, nullable: true })
  label_value!: string | null;

  @Column('varchar')
  metric_type!: 'tokens' | 'cost';

  @Column('decimal', { precision: 15, scale: 6 })
  threshold!: number;

  @Column('varchar')
  period!: 'hour' | 'day' | 'week' | 'month';

  @Column('varchar', { default: 'notify' })
  action!: 'notify' | 'block' | 'both';

  @Column('boolean', { default: true })
  is_active!: boolean;

  @Column(timestampType(), { default: timestampDefault() })
  created_at!: string;

  @Column(timestampType(), { default: timestampDefault() })
  updated_at!: string;
}
