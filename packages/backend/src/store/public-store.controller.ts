import { Controller, Get, Header, NotFoundException, Param, Query } from '@nestjs/common';
import { filterModels, toPublicModel, type ModelItem, type PublicModelItem } from 'manifest-shared';
import { Public } from '../common/decorators/public.decorator';
import { ModelCatalogService } from '../model-catalog/model-catalog.service';
import { PublicModelsQueryDto, toModelFilter } from './dto/list-models-query.dto';
import { StoreCatalogService } from './store-catalog.service';

/** How long one build of the public catalogue is served, unless a new model catalog version loads first. */
export const PUBLIC_CATALOG_TTL_MS = 5 * 60 * 1000;
const CACHE_CONTROL = `public, max-age=${PUBLIC_CATALOG_TTL_MS / 1000}`;

/**
 * The catalogue anyone can read, without an account: the site's store pages
 * and a visitor who follows a "Get" link read it. Nothing here comes from a
 * tenant, so one copy serves every caller.
 */
@Public()
@Controller('api/v1/public/store')
export class PublicStoreController {
  private cache: { builtAt: number; version: number | null; models: ModelItem[] } | null = null;

  constructor(
    private readonly catalog: StoreCatalogService,
    private readonly modelCatalog: ModelCatalogService,
  ) {}

  @Get('models')
  @Header('Cache-Control', CACHE_CONTROL)
  listModels(@Query() query: PublicModelsQueryDto): { models: PublicModelItem[] } {
    return { models: filterModels(this.models(), toModelFilter(query)).map(toPublicModel) };
  }

  @Get('models/:maker/:slug')
  @Header('Cache-Control', CACHE_CONTROL)
  getModel(@Param('maker') maker: string, @Param('slug') slug: string): PublicModelItem {
    const id = `${maker}/${slug}`;
    const model = this.models().find((item) => item.id === id);
    if (!model) throw new NotFoundException(`There is no model "${id}".`);
    return toPublicModel(model);
  }

  private models(): ModelItem[] {
    const now = Date.now();
    const version = this.modelCatalog.version();
    const cached = this.cache;
    const fresh =
      cached && cached.version === version && now - cached.builtAt < PUBLIC_CATALOG_TTL_MS;
    if (fresh) return cached.models;
    const models = this.catalog.listPublicModels();
    this.cache = { builtAt: now, version, models };
    return models;
  }
}
