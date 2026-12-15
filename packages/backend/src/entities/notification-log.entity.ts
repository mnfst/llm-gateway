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

  @Column('decimal', { precision: 15, scale: 6 })
  actual_value!: number;

  @Column('decimal', { precision: 15, scale: 6 })
  threshold_value!: number;

  @Column('varchar')
  metric_type!: string;

  /** The key of a key rule; null for a label rule. */
  @Column('varchar', { nullable: true })
  agent_name!: string | null;

  /** "name: value" of a label rule; null for a key rule. */
  @Column('varchar', { length: 150, nullable: true })
  target_label!: string | null;

  @Column(timestampType(), { default: timestampDefault() })
  sent_at!: string;
}
