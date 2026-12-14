import { IS_PUBLIC_KEY } from '../common/decorators/public.decorator';
import type { TenantModelDeprecations } from './model-deprecation.types';
import { ModelDeprecationsController } from './model-deprecations.controller';
import type { ModelDeprecationsService } from './model-deprecations.service';

describe('ModelDeprecationsController', () => {
  it('returns the deprecations of the calling tenant', async () => {
    const payload: TenantModelDeprecations = { items: [], routed: [] };
    const service = { getForTenant: jest.fn().mockResolvedValue(payload) };
    const controller = new ModelDeprecationsController(
      service as unknown as ModelDeprecationsService,
    );

    await expect(controller.getModelDeprecations({ tenantId: 't1', userId: 'u1' })).resolves.toBe(
      payload,
    );
    expect(service.getForTenant).toHaveBeenCalledWith('t1');
  });

  it('is served at GET /api/v1/model-deprecations behind the normal guards', () => {
    const prefix = Reflect.getMetadata('path', ModelDeprecationsController);
    const handler = ModelDeprecationsController.prototype.getModelDeprecations;

    expect(`${prefix}/${Reflect.getMetadata('path', handler)}`).toBe('api/v1/model-deprecations');
    expect(Reflect.getMetadata(IS_PUBLIC_KEY, handler)).toBeUndefined();
  });
});
