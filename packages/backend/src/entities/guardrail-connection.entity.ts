import { Column, Entity, Index, JoinColumn, ManyToOne, PrimaryColumn } from 'typeorm';
import type { Relation } from 'typeorm';
import { timestampDefault, timestampType } from '../common/utils/postgres-sql';
import { Tenant } from './tenant.entity';

/**
 * A guardrail from the market (Llama Guard, Presidio, Lakera Guard…) that a
 * tenant connected. `settings` holds what is not secret (endpoint, model,
 * region…); the API key is encrypted apart and never leaves the server.
 */
@Entity('guardrail_connections')
@Index('IDX_guardrail_connections_tenant', ['tenant_id'])
export class GuardrailConnection {
  @PrimaryColumn('varchar')
  id!: string;

  @Column('varchar')
  tenant_id!: string;

  /** An id of `GUARDRAIL_PROVIDER_IDS` (manifest-shared). */
  @Column('varchar')
  provider!: string;

  @Column('varchar')
  name!: string;

  @Column('jsonb', { default: () => "'{}'" })
  settings!: Record<string, string>;

  @Column('text', { nullable: true })
  api_key_encrypted!: string | null;

  @Column(timestampType(), { default: timestampDefault() })
  created_at!: string;

  @Column(timestampType(), { default: timestampDefault() })
  updated_at!: string;

  @ManyToOne(() => Tenant, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'tenant_id' })
  tenant?: Relation<Tenant>;
}
