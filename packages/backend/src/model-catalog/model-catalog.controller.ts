import { Controller, Get, HttpCode, NotFoundException, Post } from '@nestjs/common';
import { isSelfHosted } from '../common/utils/detect-self-hosted';
import { ModelCatalogService } from './model-catalog.service';
import type { ModelCatalogStatus } from './model-catalog.types';

export interface ModelCatalogRefreshResult extends ModelCatalogStatus {
  /** True when a newer catalog version was fetched and applied. */
  applied: boolean;
}

/** Whether the gateway reads Manifest's model catalog, and which version it holds. */
@Controller('api/v1/model-catalog')
export class ModelCatalogController {
  constructor(private readonly catalog: ModelCatalogService) {}

  @Get('status')
  status(): ModelCatalogStatus {
    return this.catalog.status();
  }

  /**
   * Check for a new catalog version now instead of waiting for the next
   * 15-minute poll. Self-hosted only: a Cloud call would refresh one replica
   * of many, and Cloud picks up a new version within 15 minutes anyway.
   */
  @Post('refresh')
  @HttpCode(200)
  async refresh(): Promise<ModelCatalogRefreshResult> {
    if (!isSelfHosted()) throw new NotFoundException();
    const applied = await this.catalog.refresh();
    return { applied, ...this.catalog.status() };
  }
}
