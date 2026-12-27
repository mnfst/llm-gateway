import { Entity, Column, PrimaryColumn, Index, Check } from 'typeorm';
import { timestampType, timestampDefault } from '../common/utils/postgres-sql';

export type NotificationRuleTargetType = 'agent' | 'tag';

@Entity('notification_rules')
@Index(['tenant_id', 'agent_id'])
@Index(['tenant_id', 'agent_name'])
@Index('IDX_notification_rules_tag', ['tenant_id', 'tag_name', 'tag_value'], {
  where: `"target_type" = 'tag'`,
})
@Check(
  'CHK_notification_rules_target',
  `("target_type" = 'agent' AND "agent_id" IS NOT NULL AND "agent_name" IS NOT NULL AND "tag_name" IS NULL AND "tag_value" IS NULL) OR ("target_type" = 'tag' AND "agent_id" IS NULL AND "agent_name" IS NULL AND "tag_name" IS NOT NULL AND "tag_value" IS NOT NULL)`,
)
export class NotificationRule {
  @PrimaryColumn('varchar')
  id!: string;

  @Column('varchar')
  tenant_id!: string;

  /** 'agent' limits one key; 'tag' limits every request that carried one tag pair (C6). */
  @Column('varchar', { length: 8, default: 'agent' })
  target_type!: NotificationRuleTargetType;

  /** Set for key rules, null for tag rules. */
  @Column('varchar', { nullable: true })
  agent_id!: string | null;

  /** Set for key rules, null for tag rules. */
  @Column('varchar', { nullable: true })
  agent_name!: string | null;

  /** Set for tag rules, null for key rules. */
  @Column('varchar', { length: 40, nullable: true })
  tag_name!: string | null;

  /** Set for tag rules, null for key rules. */
  @Column('varchar', { length: 100, nullable: true })
  tag_value!: string | null;

  @Column('varchar')
  metric_type!: 'tokens' | 'cost';

  @Column('decimal', { precision: 20, scale: 6 })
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
