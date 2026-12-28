import { keyUsesModel, type ModelKey } from '../src/model-keys';

const KEY: ModelKey = {
  name: 'hermes',
  display_name: 'Hermes',
  platform: null,
  can_use: true,
  limited: false,
  routes: [],
  named: null,
  redirects: [],
};

describe('keyUsesModel', () => {
  it('takes a route or a call by name, and not the mere right to use it', () => {
    expect(keyUsesModel(KEY)).toBe(false);
    expect(keyUsesModel({ ...KEY, redirects: ['openai/old'] })).toBe(true);
    expect(keyUsesModel({ ...KEY, named: { requests: 1, last_at: '' } })).toBe(true);
    const use = { where: 'tier', where_name: 'default', role: 'primary', position: 0, live: true };
    const route = { provider: 'openai', authType: 'api_key', model: 'gpt-4o' };
    expect(keyUsesModel({ ...KEY, routes: [{ ...use, route }] } as ModelKey)).toBe(true);
  });
});
