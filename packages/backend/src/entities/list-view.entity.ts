import { Column, Entity, JoinColumn, ManyToOne, PrimaryColumn } from 'typeorm';
import type { Relation } from 'typeorm';
import { Tenant } from './tenant.entity';
import { timestampDefault, timestampType } from '../common/utils/postgres-sql';

import type { ListViewColumn } from 'manifest-shared';

/**
 * What a tenant arranged on one dashboard list (the Keys list, the Requests
 * log): the order of its columns with their renamed headings, and the columns
 * it hid. The view is worked out from this row and from the tags in use
 * (`resolveListView` in manifest-shared); a list with no row was never
 * arranged. ListViewsService writes it.
 */
@Entity('list_views')
export class ListView {
  @PrimaryColumn('varchar')
  tenant_id!: string;

  @PrimaryColumn('varchar', { length: 20 })
  list!: string;

  @Column('jsonb')
  columns!: ListViewColumn[];

  /** Always written with the row; the table defaults it to `[]`. */
  @Column('jsonb')
  hidden!: string[];

  @Column(timestampType(), { default: timestampDefault() })
  updated_at!: string;

  @ManyToOne(() => Tenant, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'tenant_id' })
  tenant?: Relation<Tenant>;
}
