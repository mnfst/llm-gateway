import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import type { ModelRoute } from 'manifest-shared';
import { Repository } from 'typeorm';
import { normalizeProviderModel } from '../../common/utils/anthropic-model-id';
import { expandProviderNames } from '../../common/utils/provider-aliases';
import { ModelRedirect } from '../../entities/model-redirect.entity';
import { RoutingCacheService } from './routing-cache.service';

/** A model as a provider names it. */
export interface NamedByProvider {
  provider: string;
  model: string;
}

type RedirectFrom = Pick<ModelRedirect, 'from_provider' | 'from_model'>;

/** Whether the redirect is for this model, however its ids are written. */
export function isRedirectFrom(
  { from_provider, from_model }: RedirectFrom,
  { provider, model }: NamedByProvider,
): boolean {
  return (
    expandProviderNames([provider]).has(from_provider) &&
    normalizeProviderModel(from_provider, from_model) === normalizeProviderModel(provider, model)
  );
}

/** The replaced model as a request writes it. */
export function redirectName({ from_provider, from_model }: RedirectFrom): string {
  return from_model.startsWith(`${from_provider}/`) ? from_model : `${from_provider}/${from_model}`;
}

/** Where the requests of a key that name a replaced model go. */
@Injectable()
export class ModelRedirectsService {
  constructor(
    @InjectRepository(ModelRedirect) private readonly repo: Repository<ModelRedirect>,
    private readonly routingCache: RoutingCacheService,
  ) {}

  async list(agentId: string): Promise<ModelRedirect[]> {
    const cached = this.routingCache.getRedirects(agentId);
    if (cached) return cached;
    const rows = await this.repo.find({ where: { agent_id: agentId } });
    this.routingCache.setRedirects(agentId, rows);
    return rows;
  }

  /** `named` is only read when the key has a redirect, which is rare. */
  async find(
    agentId: string,
    named: () => Promise<readonly NamedByProvider[]>,
  ): Promise<ModelRoute | null> {
    const rows = await this.list(agentId);
    if (rows.length === 0) return null;
    const models = await named();
    return rows.find((row) => models.some((model) => isRedirectFrom(row, model)))?.to_route ?? null;
  }
}
