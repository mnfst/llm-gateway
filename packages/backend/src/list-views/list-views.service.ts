import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { ListView, type ListViewColumn } from '../entities/list-view.entity';
import { sqlNow } from '../common/utils/postgres-sql';
import type { ListId } from './list-view-rules';

@Injectable()
export class ListViewsService {
  constructor(@InjectRepository(ListView) private readonly views: Repository<ListView>) {}

  /** The saved columns of a list, or null when the tenant kept the default ones. */
  async get(tenantId: string, list: ListId): Promise<ListViewColumn[] | null> {
    const row = await this.views.findOne({ where: { tenant_id: tenantId, list } });
    return row?.columns ?? null;
  }

  async save(tenantId: string, list: ListId, columns: ListViewColumn[]): Promise<void> {
    await this.views.upsert({ tenant_id: tenantId, list, columns, updated_at: sqlNow() }, [
      'tenant_id',
      'list',
    ]);
  }

  /** Back to the default columns. */
  async reset(tenantId: string, list: ListId): Promise<void> {
    await this.views.delete({ tenant_id: tenantId, list });
  }
}
