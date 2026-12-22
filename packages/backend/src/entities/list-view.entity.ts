import { Column, Entity, JoinColumn, ManyToOne, PrimaryColumn } from 'typeorm';
import { Tenant } from './tenant.entity';
import { timestampDefault, timestampType } from '../common/utils/postgres-sql';

/** One column of a saved list view: its id and, when renamed, its heading. */
export interface ListViewColumn {
  id: string;
  label?: string;
}

/**
 * The columns a tenant chose for one dashboard list (the Keys list, the
 * Requests log): which ones show, in which order, under which heading. A list
 * with no row shows its default columns. ListViewsService writes it.
 */
@Entity('list_views')
export class ListView {
  @PrimaryColumn('varchar')
  tenant_id!: string;

  @PrimaryColumn('varchar', { length: 20 })
  list!: string;

  @Column('jsonb')
  columns!: ListViewColumn[];

  @Column(timestampType(), { default: timestampDefault() })
  updated_at!: string;

  @ManyToOne(() => Tenant, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'tenant_id' })
  tenant?: Tenant;
}
