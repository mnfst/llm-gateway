import { NotFoundException } from '@nestjs/common';
import { ModelCatalogController } from './model-catalog.controller';
import type { ModelCatalogService } from './model-catalog.service';

describe('ModelCatalogController', () => {
  const env = process.env['MANIFEST_MODE'];
  afterEach(() => {
    if (env === undefined) delete process.env['MANIFEST_MODE'];
    else process.env['MANIFEST_MODE'] = env;
  });

  const status = { enabled: true, loaded: true, version: 3 } as ReturnType<
    ModelCatalogService['status']
  >;
  const service = (applied: boolean) =>
    ({
      status: () => status,
      refresh: jest.fn().mockResolvedValue(applied),
    }) as unknown as ModelCatalogService & { refresh: jest.Mock };

  it('returns the catalog status', () => {
    expect(new ModelCatalogController(service(false)).status()).toBe(status);
  });

  it('checks for a new version now on a self-hosted install', async () => {
    process.env['MANIFEST_MODE'] = 'selfhosted';
    const svc = service(true);
    expect(await new ModelCatalogController(svc).refresh()).toEqual({ applied: true, ...status });
    expect(svc.refresh).toHaveBeenCalled();
  });

  it('does not exist on Cloud', async () => {
    process.env['MANIFEST_MODE'] = 'cloud';
    const svc = service(true);
    await expect(new ModelCatalogController(svc).refresh()).rejects.toThrow(NotFoundException);
    expect(svc.refresh).not.toHaveBeenCalled();
  });
});
