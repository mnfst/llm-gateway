import { ModelRedirectsService, redirectName } from '../model-redirects.service';
import { RoutingCacheService } from '../routing-cache.service';

const TO = { provider: 'openai', authType: 'api_key', model: 'gpt-5' };
const redirect = { from_provider: 'gemini', from_model: 'pro', to_route: TO };

describe('ModelRedirectsService', () => {
  const setup = (rows: object[]) => {
    const repo = { find: jest.fn().mockResolvedValue(rows) };
    const cache = new RoutingCacheService();
    return { repo, cache, service: new ModelRedirectsService(repo as never, cache) };
  };

  it('does not read what a name means for a key without a redirect', async () => {
    const { service } = setup([]);
    const named = jest.fn();
    await expect(service.find('a', named)).resolves.toBeNull();
    expect(named).not.toHaveBeenCalled();
  });

  it('finds the redirect of a named model, an alias of its provider included', async () => {
    const { service, repo, cache } = setup([redirect]);
    const find = (provider: string, model: string) =>
      service.find('a', async () => [{ provider, model }]);
    await expect(find('Google', 'pro')).resolves.toBe(TO);
    await expect(find('google', 'flash')).resolves.toBeNull();
    expect(repo.find).toHaveBeenCalledTimes(1);
    cache.invalidateAgent('a');
    await find('google', 'pro');
    expect(repo.find).toHaveBeenCalledTimes(2);
  });
});

it('writes the replaced model as a request does', () => {
  expect(redirectName(redirect)).toBe('gemini/pro');
  expect(redirectName({ from_provider: 'custom:1', from_model: 'custom:1/x' })).toBe('custom:1/x');
});
