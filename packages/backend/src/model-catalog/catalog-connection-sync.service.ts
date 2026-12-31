import { Injectable, Logger, type OnModuleInit } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Like, Repository } from 'typeorm';
import { connectionEndpoint } from '../common/utils/compatible-endpoint';
import { TenantProvider } from '../entities/tenant-provider.entity';
import { ModelDiscoveryService } from '../model-discovery/model-discovery.service';
import { catalogModelList } from './catalog-model-additions';
import { ModelCatalogService } from './model-catalog.service';

/**
 * Keeps the stored model list of every connection to a provider without gateway
 * code equal to the catalog's, each time a new catalog version loads. Only
 * lists that changed are written.
 */
@Injectable()
export class CatalogConnectionSyncService implements OnModuleInit {
  private readonly logger = new Logger(CatalogConnectionSyncService.name);

  constructor(
    private readonly catalog: ModelCatalogService,
    private readonly discovery: ModelDiscoveryService,
    @InjectRepository(TenantProvider) private readonly repo: Repository<TenantProvider>,
  ) {}

  onModuleInit(): void {
    this.catalog.onChange(() => this.sync());
  }

  async sync(): Promise<number> {
    const rows = await this.repo.find({
      where: [
        { is_active: true, region: Like('openai:https://%') },
        { is_active: true, region: Like('anthropic:https://%') },
      ],
    });
    let updated = 0;
    for (const row of rows) {
      if (!connectionEndpoint(row.provider, row.region) || !this.isOutdated(row)) continue;
      try {
        await this.discovery.discoverModels(row);
        updated++;
      } catch (err) {
        this.logger.warn(`Could not update the models of ${row.provider}: ${String(err)}`);
      }
    }
    if (updated > 0) this.logger.log(`Model catalog: updated ${updated} connections`);
    return updated;
  }

  private isOutdated({ provider, auth_type, cached_models }: TenantProvider): boolean {
    const entries = this.catalog.modelsFor(provider, auth_type);
    const models = catalogModelList(entries, provider, auth_type);
    return models.length > 0 && JSON.stringify(models) !== JSON.stringify(cached_models);
  }
}
