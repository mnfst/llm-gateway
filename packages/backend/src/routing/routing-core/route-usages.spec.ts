import type { ModelRoute } from 'manifest-shared';
import type { HeaderTier } from '../../entities/header-tier.entity';
import type { SpecificityAssignment } from '../../entities/specificity-assignment.entity';
import type { TierAssignment } from '../../entities/tier-assignment.entity';
import { headerTierUsages, specificityUsages, tierUsages, type RoutedAgent } from './route-usages';

const route = (model: string, provider = 'openai'): ModelRoute => ({
  provider,
  authType: 'api_key',
  model,
});

const agents = new Map<string, RoutedAgent>([
  [
    'a-plain',
    {
      id: 'a-plain',
      name: 'plain',
      display_name: null,
      agent_platform: null,
      allowed_models: null,
      complexity_routing_enabled: false,
    },
  ],
  [
    'a-scored',
    {
      id: 'a-scored',
      name: 'scored',
      display_name: 'Scored',
      agent_platform: null,
      allowed_models: null,
      complexity_routing_enabled: true,
    },
  ],
]);

const tier = (agent_id: string, slot: string, fields: Partial<TierAssignment> = {}) =>
  ({
    agent_id,
    tier: slot,
    override_route: null,
    auto_assigned_route: null,
    fallback_routes: null,
    ...fields,
  }) as TierAssignment;

/** The names the tests give to rules, and where each keeps its parameters. */
const scopeOf = (name: string) =>
  name === 'coding'
    ? 'specificity:coding'
    : name === 'Premium'
      ? 'header:undefined'
      : `tier:${name}`;

describe('tierUsages', () => {
  it('lists the primary then the fallbacks of a tier', () => {
    const usages = tierUsages(
      [
        tier('a-plain', 'default', {
          override_route: route('gpt-4o'),
          fallback_routes: [route('gpt-4o-mini'), route('claude', 'anthropic')],
        }),
      ],
      agents,
    );

    expect(usages).toEqual([
      {
        agentId: 'a-plain',
        where: 'tier',
        whereName: 'default',
        scopeKey: scopeOf('default'),
        live: true,
        role: 'primary',
        position: 0,
        route: route('gpt-4o', 'openai'),
      },
      {
        agentId: 'a-plain',
        where: 'tier',
        whereName: 'default',
        scopeKey: scopeOf('default'),
        live: true,
        role: 'fallback',
        position: 1,
        route: route('gpt-4o-mini', 'openai'),
      },
      {
        agentId: 'a-plain',
        where: 'tier',
        whereName: 'default',
        scopeKey: scopeOf('default'),
        live: true,
        role: 'fallback',
        position: 2,
        route: route('claude', 'anthropic'),
      },
    ]);
  });

  it('falls back to the auto-assigned route, as the proxy does', () => {
    const usages = tierUsages(
      [tier('a-plain', 'default', { auto_assigned_route: route('gpt-4o') })],
      agents,
    );

    expect(usages).toEqual([
      expect.objectContaining({ role: 'primary', position: 0, route: route('gpt-4o') }),
    ]);
  });

  it('keeps tier fallbacks live without a primary', () => {
    const usages = tierUsages(
      [tier('a-plain', 'default', { fallback_routes: [route('gpt-4o')] })],
      agents,
    );

    expect(usages).toEqual([expect.objectContaining({ role: 'fallback', live: true })]);
  });

  it('routes through the default tier only while complexity routing is off', () => {
    const rows = [
      tier('a-plain', 'default', { override_route: route('m1') }),
      tier('a-plain', 'standard', { override_route: route('m2') }),
      tier('a-scored', 'default', { override_route: route('m3') }),
      tier('a-scored', 'standard', { override_route: route('m4') }),
      tier('a-gone', 'standard', { override_route: route('m5') }),
    ];

    const live = Object.fromEntries(tierUsages(rows, agents).map((u) => [u.route.model, u.live]));

    expect(live).toEqual({ m1: true, m2: false, m3: false, m4: true, m5: false });
  });

  it('orders tiers default first, then the scoring tiers, then unknown slots', () => {
    const rows = ['legacy', 'reasoning', 'simple', 'default', 'complex', 'standard'].map((slot) =>
      tier('a-scored', slot, { override_route: route(slot) }),
    );

    expect(tierUsages(rows, agents).map((u) => u.whereName)).toEqual([
      'default',
      'simple',
      'standard',
      'complex',
      'reasoning',
      'legacy',
    ]);
    expect(rows[0].tier).toBe('legacy');
  });

  it('ignores malformed stored routes', () => {
    const usages = tierUsages(
      [
        tier('a-plain', 'default', {
          override_route: { model: 'x' } as never,
          fallback_routes: 'x' as never,
        }),
      ],
      agents,
    );

    expect(usages).toEqual([]);
  });
});

describe('specificityUsages', () => {
  const row = (agent_id: string, fields: Partial<SpecificityAssignment> = {}) =>
    ({
      agent_id,
      category: 'coding',
      is_active: true,
      override_route: route('gpt-4o'),
      auto_assigned_route: null,
      fallback_routes: [route('gpt-4o-mini')],
      ...fields,
    }) as SpecificityAssignment;

  it('is live when active on an agent with complexity routing on', () => {
    expect(specificityUsages([row('a-scored')], agents)).toEqual([
      {
        agentId: 'a-scored',
        where: 'specificity',
        whereName: 'coding',
        scopeKey: scopeOf('coding'),
        live: true,
        role: 'primary',
        position: 0,
        route: route('gpt-4o', 'openai'),
      },
      {
        agentId: 'a-scored',
        where: 'specificity',
        whereName: 'coding',
        scopeKey: scopeOf('coding'),
        live: true,
        role: 'fallback',
        position: 1,
        route: route('gpt-4o-mini', 'openai'),
      },
    ]);
  });

  it('is not live when inactive, or when the agent has complexity routing off', () => {
    const usages = [
      ...specificityUsages([row('a-scored', { is_active: false })], agents),
      ...specificityUsages([row('a-plain')], agents),
    ];

    expect(usages).toHaveLength(4);
    expect(usages.every((u) => !u.live)).toBe(true);
  });

  it('does not count the auto-assigned route, and leaves fallbacks unused without a primary', () => {
    const usages = specificityUsages(
      [row('a-scored', { override_route: null, auto_assigned_route: route('auto') })],
      agents,
    );

    expect(usages).toEqual([expect.objectContaining({ role: 'fallback', live: false })]);
  });
});

describe('headerTierUsages', () => {
  const row = (fields: Partial<HeaderTier> = {}) =>
    ({
      agent_id: 'a-plain',
      name: 'Premium',
      enabled: true,
      override_route: route('gpt-4o'),
      fallback_routes: [route('gpt-4o-mini')],
      ...fields,
    }) as HeaderTier;

  it('is live while enabled', () => {
    expect(headerTierUsages([row()])).toEqual([
      {
        agentId: 'a-plain',
        where: 'header',
        whereName: 'Premium',
        scopeKey: scopeOf('Premium'),
        live: true,
        role: 'primary',
        position: 0,
        route: route('gpt-4o', 'openai'),
      },
      {
        agentId: 'a-plain',
        where: 'header',
        whereName: 'Premium',
        scopeKey: scopeOf('Premium'),
        live: true,
        role: 'fallback',
        position: 1,
        route: route('gpt-4o-mini', 'openai'),
      },
    ]);
  });

  it('is not live while disabled', () => {
    expect(headerTierUsages([row({ enabled: false })]).every((u) => !u.live)).toBe(true);
  });

  it('leaves fallbacks unused, and lists no primary, when no model is picked', () => {
    expect(headerTierUsages([row({ override_route: null })])).toEqual([
      expect.objectContaining({ role: 'fallback', live: false }),
    ]);
    expect(headerTierUsages([row({ override_route: null, fallback_routes: null })])).toEqual([]);
  });
});
