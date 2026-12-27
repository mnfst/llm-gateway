import { Column, Entity, JoinColumn, ManyToOne, PrimaryColumn } from 'typeorm';
import type { Relation } from 'typeorm';
import { Tenant } from './tenant.entity';
import { timestampDefault, timestampType } from '../common/utils/postgres-sql';

/**
 * Every tag pair a tenant has ever put on a key. It feeds
 * GET /api/v1/tags and the name suggestions; requests themselves keep their
 * own copy in `requests.tags`. TenantTagsService upserts it.
 */
@Entity('tenant_tags')
export class TenantTag {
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

  @ManyToOne(() => Tenant, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'tenant_id' })
  tenant?: Relation<Tenant>;
}
