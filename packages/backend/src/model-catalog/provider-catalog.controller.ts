import { Controller, Get } from '@nestjs/common';
import { ProviderCatalogService, type ProviderCatalogResponse } from './provider-catalog.service';

/** The providers that can be connected, as the model catalog lists them. */
@Controller('api/v1/provider-catalog')
export class ProviderCatalogController {
  constructor(private readonly providers: ProviderCatalogService) {}

  @Get()
  list(): ProviderCatalogResponse {
    return this.providers.list();
  }
}
