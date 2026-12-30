import { Column, Entity, PrimaryColumn } from 'typeorm';
import { timestampDefault, timestampType } from '../common/utils/postgres-sql';

/**
 * The last model catalog this install applied, with its signature. It is read
 * back at startup, so routes to models only the catalog lists keep working
 * when the catalog cannot be reached. One row; ModelCatalogStore writes it.
 */
@Entity('model_catalog_snapshots')
export class ModelCatalogSnapshot {
  @PrimaryColumn('varchar')
  id!: string;

  /** Where it was read from: a copy of another catalog is not used. */
  @Column('varchar')
  url!: string;

  /** The document exactly as signed, gzipped. */
  @Column('bytea')
  body!: Buffer;

  @Column('varchar')
  signature!: string;

  @Column('varchar', { nullable: true })
  etag!: string | null;

  @Column(timestampType(), { default: timestampDefault() })
  saved_at!: string;
}
