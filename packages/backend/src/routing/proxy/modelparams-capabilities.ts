import { createRequire } from 'node:module';

export interface ParameterCapabilityEndpoint {
  provider: string;
  authType: 'api_key' | 'subscription';
  apiSurface: string;
}

interface ParameterCapabilityRoute extends ParameterCapabilityEndpoint {
  model: string;
  params: string[];
}

const { routes } = createRequire(__filename)('modelparams/parameter-capabilities.json') as {
  routes: readonly ParameterCapabilityRoute[];
};

export function isConfigurableModelParameter(
  endpoint: ParameterCapabilityEndpoint,
  model: string,
  path: string,
): boolean {
  return routes.some(
    (route) =>
      route.provider === endpoint.provider &&
      route.authType === endpoint.authType &&
      route.apiSurface === endpoint.apiSurface &&
      route.model === model &&
      route.params.includes(path),
  );
}
