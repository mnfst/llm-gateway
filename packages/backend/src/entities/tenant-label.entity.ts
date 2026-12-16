import { Column, Entity, JoinColumn, ManyToOne, PrimaryColumn } from 'typeorm';
import { Tenant } from './tenant.entity';
import { timestampDefault, timestampType } from '../common/utils/postgres-sql';

/**
 * Every label pair a tenant has used, on a key or in a request header. It feeds
 * GET /api/v1/labels and the name suggestions; requests themselves keep their
 * own copy in `requests.labels`. TenantLabelsService upserts it.
 */
@Entity('tenant_labels')
export class TenantLabel {
  @PrimaryColumn('varchar')
  tenant_id!: string;

  @PrimaryColumn('varchar', { length: 40 })
  name!: string;

  @PrimaryColumn('varchar', { length: 100 })
  value!: string;

  @Column(timestampType(), { default: timestampDefault() })
  first_seen_at!: string;

  @Column(timestampType(), { default: timestampDefault() })
  last_seen_at!: string;

  /**
   * True once a key carried the pair, false when only request headers did,
   * null when that is unknown (pairs recorded before the column). LEAD-D23.
   */
  @Column('boolean', { nullable: true })
  key_carried!: boolean | null;

  @ManyToOne(() => Tenant, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'tenant_id' })
  tenant?: Tenant;
}
