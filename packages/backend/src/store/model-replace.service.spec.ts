import type { ModelReplacement, ModelRoute, ModelUse, ReplacementChoice } from 'manifest-shared';
import { HeaderTier } from '../entities/header-tier.entity';
import { ModelRedirect } from '../entities/model-redirect.entity';
import { SpecificityAssignment } from '../entities/specificity-assignment.entity';
import { TierAssignment } from '../entities/tier-assignment.entity';
import { ModelReplaceService } from './model-replace.service';

const route = (model: string): ModelRoute => ({ provider: 'openai', authType: 'api_key', model });
const [A, B, C] = ['a', 'b', 'c'].map(route);
const choice = (model: string, part: Partial<ReplacementChoice> = {}): ReplacementChoice => ({
  ...route(model),
  item_id: `openai/${model}`,
  name: model,
  provider_name: 'OpenAI',
  connections: ['c1'],
  context_window: 10,
  features: [],
  output_modalities: ['text'],
  input_price: 1,
  output_price: 1,
  compare_price: 2,
  ...part,
});
const use = (part: Partial<ModelUse> = {}): ModelUse => ({
  key: 'hermes',
  where: 'tier',
  where_name: 'default',
  role: 'primary',
  position: 0,
  live: true,
  route: A,
  listed: A,
  item_id: 'openai/a',
  name: 'A',
  requests: null,
  has_params: false,
  ...part,
});
const swap = (to: ModelRoute | null, part: Partial<ModelUse> = {}): ModelReplacement => ({
  ...use(part),
  to,
});

describe('ModelReplaceService', () => {
  const setup = (uses: ModelUse[] = [use()], choices = [choice('a'), choice('b')]) => {
    const tier = Object.assign(new TierAssignment(), {
      tier: 'default',
      override_route: A,
      auto_assigned_route: null,
      fallback_routes: null,
      response_mode: 'buffered',
    });
    const task = Object.assign(new SpecificityAssignment(), {
      category: 'coding',
      override_route: A,
      auto_assigned_route: C,
      fallback_routes: null,
      response_mode: 'buffered',
    });
    const redirects: ModelRedirect[] = [];
    const rows = new Map<unknown, unknown>([
      [TierAssignment, tier],
      [SpecificityAssignment, task],
      [HeaderTier, null],
    ]);
    const manager = {
      findOne: jest.fn(async (entity: unknown, { where }: { where: Partial<ModelRedirect> }) =>
        entity === ModelRedirect
          ? (redirects.find((row) => row.from_model === where.from_model) ?? null)
          : rows.get(entity),
      ),
      find: jest.fn(async () => redirects),
      save: jest.fn(),
      delete: jest.fn(),
      upsert: jest.fn(),
    };
    const key = {
      name: 'hermes',
      display_name: 'Hermes',
      platform: null,
      allowed: null,
      connections: ['c1'],
    };
    const account = { uses, keys: [key], choices, agentIds: new Map([['hermes', 'a1']]) };
    const load = jest.fn().mockResolvedValue(account);
    const cache = { invalidateAgent: jest.fn() };
    const bus = { emit: jest.fn() };
    const service = new ModelReplaceService(
      { transaction: (work: (m: typeof manager) => Promise<void>) => work(manager) } as never,
      { load } as never,
      cache as never,
      bus as never,
    );
    return { service, manager, tier, task, redirects, cache, bus };
  };

  it('replaces with the suggestion of each key, then tells the other pages', async () => {
    const { service, tier, cache, bus } = setup([use({ has_params: true })]);
    const result = await service.replace('t', { model: 'openai/a' }, { userId: 'u' });
    expect(result.changes).toEqual([
      expect.objectContaining({ to: B, params_reset: true, duplicate: false }),
    ]);
    expect(tier.override_route).toEqual(B);
    expect(cache.invalidateAgent).toHaveBeenCalledWith('a1');
    expect(bus.emit).toHaveBeenCalledWith('t', 'agent', 'u');
  });

  it('refuses when a key has no suggestion, and names it in a dry run', async () => {
    const weak = [choice('a'), choice('b', { context_window: 1 })];
    const { service, cache } = setup([use()], weak);
    await expect(service.replace('t', { model: 'openai/a' })).rejects.toThrow(
      'No active model does as much for: "hermes" (tier default). Say which one to use.',
    );
    const dry = await service.replace('t', { model: 'openai/a' }, { dryRun: true });
    expect(dry).toMatchObject({ applied: false, changes: [], unresolved: [use()] });
    expect(cache.invalidateAgent).not.toHaveBeenCalled();
  });

  it('takes the way to serve the model that suits the key, and leaves some keys out', async () => {
    const plan = choice('b', { authType: 'subscription' });
    const { service, tier } = setup([use()], [choice('a'), plan, choice('b')]);
    const wish = { model: 'openai/a', with: 'openai/b' };
    const none = await service.replace('t', { ...wish, except: ['hermes'] });
    expect(none.changes).toEqual([]);
    await service.replace('t', { ...wish, agents: ['hermes'] });
    expect(tier.override_route).toEqual(B);
    tier.override_route = A;
    await service.replace('t', { model: 'openai/a', with: null });
    expect(tier.override_route).toBeNull();
    const off = setup([use()], [choice('a'), choice('b', { connections: [] })]).service;
    await expect(off.replace('t', wish)).rejects.toThrow('cannot use "openai/b"');
    await expect(off.replace('t', { replacements: [swap(B)] })).rejects.toThrow('cannot use b');
    const lost = { ...swap(B), key: 'z' };
    await expect(off.replace('t', { replacements: [lost] })).rejects.toThrow('"z" not found');
  });

  it('refuses an unknown model, an unknown key and an account without a key', async () => {
    const { service } = setup();
    const everywhere = { model: 'openai/a', with: 'nope' };
    await expect(service.replace('t', everywhere)).rejects.toThrow('serves "nope"');
    // Nothing uses the model replaced: a mistyped id is refused all the same.
    const unused = { model: 'openai/nobody-uses-this', with: 'nope' };
    await expect(service.replace('t', unused)).rejects.toThrow('serves "nope"');
    await expect(service.replace('t', { model: 'x', agents: ['z'] })).rejects.toThrow('"z"');
    await expect(service.replace(null, everywhere)).rejects.toThrow('no key yet');
  });

  it('replaces the model of a task type, and nothing in a rule that is gone', async () => {
    const { service, task, tier } = setup();
    const coding = swap(B, { where: 'specificity', where_name: 'coding' });
    const { undo } = await service.replace('t', { replacements: [coding] });
    expect(task).toMatchObject({ override_route: B, auto_assigned_route: C });
    expect(undo!.rules[0].before.auto_assigned_route).toBeNull();
    Object.assign(tier, { fallback_routes: [B] });
    const both = await service.replace('t', {
      replacements: [swap(B), swap(null, { ...coding, route: B })],
    });
    expect(both.changes.map((change) => change.duplicate)).toEqual([true, false]);
    await service.undo('t', both.undo!);
    expect(tier).toMatchObject({ override_route: A, fallback_routes: [B] });
    const header = swap(B, { where: 'header', where_name: 'Gone' });
    await expect(service.replace('t', { replacements: [header] })).rejects.toThrow('changed since');
  });

  it('keeps a rule that must stream able to, unless no model is left in it', async () => {
    const { service, tier } = setup();
    Object.assign(tier, { response_mode: 'stream' });
    await service.replace('t', { replacements: [swap(null)] });
    expect(tier.override_route).toBeNull();
  });

  it('writes, moves and removes the redirect of a named model', async () => {
    const { service, manager, redirects } = setup();
    const named = (to: ModelRoute | null) => swap(to, { where: 'named', where_name: 'a' });
    await service.replace('t', { replacements: [named(null)] });
    expect(manager.upsert).not.toHaveBeenCalled();
    const { undo } = await service.replace('t', { replacements: [named(B)] });
    const row = { agent_id: 'a1', from_provider: 'openai', from_model: 'a', to_route: B };
    expect(manager.upsert.mock.calls[0][1]).toMatchObject({ ...row, tenant_id: 't' });
    expect(undo!.redirects).toEqual([
      { key: 'hermes', from_provider: 'openai', from_model: 'a', before: null, after: B },
    ]);

    redirects.push({ id: 'r1', ...row } as ModelRedirect);
    const redirected = (to: ModelRoute | null, from = B) =>
      swap(to, { where: 'redirect', where_name: 'openai/a', route: from });
    // Back to the model itself: no redirect is needed any more.
    await service.replace('t', { replacements: [redirected(A)] });
    expect(manager.delete).toHaveBeenCalledWith(ModelRedirect, { id: 'r1' });
    await expect(service.replace('t', { replacements: [redirected(null, C)] })).rejects.toThrow(
      'changed since',
    );
    const gone = { ...redirected(null), where_name: 'openai/z' };
    await expect(service.replace('t', { replacements: [gone] })).rejects.toThrow('changed since');

    await service.undo('t', undo!);
    expect(manager.delete).toHaveBeenCalledTimes(2);
  });

  it('does not undo over a later change, nor for a key that is gone', async () => {
    const { service, manager } = setup();
    const { undo } = await service.replace('t', { replacements: [swap(B)] });
    await service.replace('t', { replacements: [swap(A, { route: B })] });
    await expect(service.undo('t', undo!)).rejects.toThrow('changed since');
    await expect(service.undo(null, undo!)).rejects.toThrow('Key "hermes" not found');
    await expect(service.undo(null, { rules: [], redirects: [] })).resolves.toBeUndefined();
    const redirect = { key: 'hermes', from_provider: 'openai', from_model: 'a' };
    manager.findOne.mockResolvedValueOnce(null);
    await expect(
      service.undo('t', { rules: [], redirects: [{ ...redirect, before: null, after: B }] }),
    ).rejects.toThrow('changed since');
  });
});
