import { Entity, Column, PrimaryColumn, Index } from 'typeorm';
import { timestampType, timestampDefault } from '../common/utils/postgres-sql';

@Entity('notification_logs')
@Index(['rule_id', 'period_start'], { unique: true })
export class NotificationLog {
  @PrimaryColumn('varchar')
  id!: string;

  @Column('varchar')
  rule_id!: string;

  @Column(timestampType())
  period_start!: string;

  @Column(timestampType())
  period_end!: string;

  @Column('decimal', { precision: 20, scale: 6 })
  actual_value!: number;

  @Column('decimal', { precision: 20, scale: 6 })
  threshold_value!: number;

  @Column('varchar')
  metric_type!: string;

  /** The key of a key rule; null for a tag rule. */
  @Column('varchar', { nullable: true })
  agent_name!: string | null;

  /** "name: value" of a tag rule; null for a key rule. */
  @Column('varchar', { length: 150, nullable: true })
  target_tag!: string | null;

  @Column(timestampType(), { default: timestampDefault() })
  sent_at!: string;

  /** When to send the alert email again after a failure; null when there is nothing to send. */
  @Column('timestamptz', { nullable: true })
  email_retry_at!: Date | null;

  @Column('smallint', { default: 0 })
  email_failures!: number;
}
