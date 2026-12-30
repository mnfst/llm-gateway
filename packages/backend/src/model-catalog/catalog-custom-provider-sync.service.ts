import { Injectable, Logger, type OnModuleInit } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { IsNull, Not, Repository } from 'typeorm';
import { CustomProvider, type CustomProviderModel } from '../entities/custom-provider.entity';
import { CustomProviderService } from '../routing/custom-provider/custom-provider.service';
import { ModelCatalogService } from './model-catalog.service';
import type { ModelCatalog } from './model-catalog.types';
import { catalogCustomModels } from './provider-catalog.service';

/**
 * Keeps the model list of every custom provider connected from the catalog
 * equal to the catalog's, each time a new catalog version loads. Goes
 * through `CustomProviderService.update`, so pricing and routing caches are
 * refreshed exactly as after a manual edit. Only linked providers are
 * touched, and only when their list actually changed.
 */
@Injectable()
export class CatalogCustomProviderSyncService implements OnModuleInit {
  private readonly logger = new Logger(CatalogCustomProviderSyncService.name);

  constructor(
    private readonly catalog: ModelCatalogService,
    private readonly customProviders: CustomProviderService,
    @InjectRepository(CustomProvider) private readonly repo: Repository<CustomProvider>,
  ) {}

  onModuleInit(): void {
    this.catalog.onChange((catalog) => this.sync(catalog));
  }

  async sync(catalog: ModelCatalog): Promise<number> {
    const linked = await this.repo.find({ where: { catalog_provider_id: Not(IsNull()) } });
    let updated = 0;
    for (const cp of linked) {
      const id = cp.catalog_provider_id!;
      if (!catalog.providers.has(id.toLowerCase())) continue;
      const models = catalogCustomModels(this.catalog.modelsFor(id, 'api_key'));
      if (models.length === 0 || follows(cp.models, models)) continue;
      try {
        await this.customProviders.update(cp.id, cp.tenant_id, { models });
        updated++;
      } catch (err) {
        this.logger.warn(`Could not sync ${cp.name} from the model catalog: ${String(err)}`);
      }
    }
    if (updated > 0) this.logger.log(`Model catalog: updated ${updated} connected providers`);
    return updated;
  }
}

/**
 * True when the stored rows already say what the catalog says. They can say
 * more: saving a row fills in what the catalog leaves out.
 */
function follows(stored: CustomProviderModel[], wanted: CustomProviderModel[]): boolean {
  if (stored.length !== wanted.length) return false;
  return wanted.every((model, i) => {
    const row = new Map<string, unknown>(Object.entries(stored[i]!));
    return Object.entries(model).every(([field, value]) => row.get(field) === value);
  });
}
