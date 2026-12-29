import { Column, Entity, JoinColumn, ManyToOne, PrimaryColumn } from 'typeorm';
import { Tenant } from './tenant.entity';
import { timestampDefault, timestampType } from '../common/utils/postgres-sql';

import type { PageBlock } from 'manifest-shared';

/**
 * What a tenant arranged on one dashboard page (the Overview): every block in
 * order with its width, and the blocks it hid. The layout is worked out from
 * this row and the blocks of the page (`resolvePageLayout` in
 * manifest-shared); a page with no row was never arranged.
 * PageLayoutsService writes it.
 */
@Entity('page_layouts')
export class PageLayout {
  @PrimaryColumn('varchar')
  tenant_id!: string;

  @PrimaryColumn('varchar', { length: 20 })
  page!: string;

  @Column('jsonb')
  blocks!: PageBlock[];

  /** Always written with the row; the table defaults it to `[]`. */
  @Column('jsonb')
  hidden!: string[];

  @Column(timestampType(), { default: timestampDefault() })
  updated_at!: string;

  @ManyToOne(() => Tenant, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'tenant_id' })
  tenant?: Tenant;
}
