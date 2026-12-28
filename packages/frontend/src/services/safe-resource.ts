import { createResource, type Resource } from 'solid-js';

/**
 * createResource, but reading a failed resource answers undefined. Solid
 * throws the error again on every read, which takes the whole page down before
 * its error state can show. `resource.error` still tells that it failed.
 */
export const createSafeResource = ((...args: Parameters<typeof createResource>) => {
  const [resource, actions] = createResource(...args);
  const read = () => (resource.error ? undefined : resource());
  Object.defineProperties(read, {
    state: { get: () => resource.state },
    error: { get: () => resource.error },
    loading: { get: () => resource.loading },
    latest: { get: () => (resource.error ? undefined : resource.latest) },
  });
  return [read as Resource<unknown>, actions];
}) as typeof createResource;
