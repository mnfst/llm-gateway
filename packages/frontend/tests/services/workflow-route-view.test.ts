import { describe, expect, it } from 'vitest';
import {
  createBlockNode,
  createDefaultWorkflow,
  createInferenceNode,
  createMaskingWorkflow,
  createTierWorkflow,
  startNode,
  workflow,
} from 'manifest-shared';
import {
  DEFAULT_ROUTE_NAME,
  EMPTY_CATALOG,
  NO_MODEL,
  answerIsChecked,
  cannotStream,
  defaultKeyRoute,
  fallbackCount,
  findRoute,
  keyRoutes,
  moveFallback,
  routeAsTier,
  routeIssues,
  routeModelInfo,
  routeModelLabel,
  routeOfStep,
  routeStreams,
  stepOrder,
  tierKeyRoute,
} from '../../src/services/workflow-route-view';
import {
  available,
  customRoute,
  defaultRoute,
  headerTier,
  modelRoute,
  tierRow,
} from './workflow-route.fixtures';

describe('the routes of a key', () => {
  it('reads the default route from its tier row, the model picked for it first', () => {
    const picked = modelRoute('gpt-x');
    const auto = modelRoute('auto-pick');
    expect(defaultKeyRoute(undefined)).toEqual({
      id: null,
      slot: 'default',
      name: DEFAULT_ROUTE_NAME,
      color: null,
      primary: null,
      fallbacks: [],
      responseMode: 'buffered',
      paramsScope: 'tier:default',
    });
    expect(defaultKeyRoute(tierRow({ auto_assigned_route: auto })).primary).toEqual(auto);
    const full = defaultKeyRoute(
      tierRow({
        override_route: picked,
        auto_assigned_route: auto,
        fallback_routes: [auto],
        response_mode: 'stream',
      }),
    );
    expect(full).toMatchObject({ primary: picked, fallbacks: [auto], responseMode: 'stream' });
  });

  it('reads a custom route from its tier', () => {
    const tier = headerTier('tier-1', { name: 'Premium', badge_color: 'rose' });
    expect(tierKeyRoute(tier)).toEqual({
      id: 'tier-1',
      slot: 'tier-1',
      name: 'Premium',
      color: 'rose',
      primary: null,
      fallbacks: [],
      responseMode: 'buffered',
      paramsScope: 'header:tier-1',
    });
    const set = headerTier('tier-2', {
      override_route: modelRoute('gpt-x'),
      fallback_routes: [modelRoute('gpt-y')],
      response_mode: 'stream',
    });
    expect(tierKeyRoute(set)).toMatchObject({
      primary: modelRoute('gpt-x'),
      fallbacks: [modelRoute('gpt-y')],
      responseMode: 'stream',
    });
  });

  it('lists the default route first, then the custom tiers in the order they are checked', () => {
    const routes = keyRoutes(
      [tierRow({ tier: 'simple', override_route: modelRoute('small') }), tierRow()],
      [headerTier('b', { sort_order: 2 }), headerTier('a', { sort_order: 1 })],
    );
    expect(routes.map((route) => route.slot)).toEqual(['default', 'a', 'b']);
    expect(routes[0]!.primary).toBeNull();
    expect(keyRoutes([], []).map((route) => route.name)).toEqual([DEFAULT_ROUTE_NAME]);
  });

  it('finds the route a step or a run names', () => {
    const routes = [defaultRoute(), customRoute('tier-1')];
    expect(findRoute(routes, null)).toBe(routes[0]);
    expect(findRoute(routes, 'tier-1')).toBe(routes[1]);
    expect(findRoute(routes, 'gone')).toBeUndefined();
    expect(routeOfStep(createInferenceNode('m'), routes)).toBe(routes[0]);
    expect(routeOfStep(createInferenceNode('m', 'tier-1'), routes)).toBe(routes[1]);
    expect(routeOfStep(createInferenceNode('m', 'gone'), routes)).toBeUndefined();
    // A step told to use a custom route that has not picked one yet.
    expect(routeOfStep({ source: 'tier', tier: null }, routes)).toBeUndefined();
  });

  it('hands a route to the pickers of the routing page as a tier', () => {
    const route = customRoute('tier-1', {
      primary: modelRoute('gpt-x'),
      fallbacks: [modelRoute('gpt-y')],
      responseMode: 'stream',
    });
    expect(routeAsTier(route)).toEqual({
      id: 'tier-1',
      agent_id: '',
      tier: 'tier-1',
      override_route: modelRoute('gpt-x'),
      auto_assigned_route: null,
      fallback_routes: [modelRoute('gpt-y')],
      response_mode: 'stream',
      updated_at: '',
    });
    expect(routeAsTier(defaultRoute()).fallback_routes).toBeNull();
    expect(EMPTY_CATALOG).toEqual({ routes: [], models: [], customProviders: [] });
  });
});

describe('the model of a route', () => {
  const models = [
    available('gpt-x', 'openrouter', { display_name: 'GPT X (router)', capabilities: [] }),
    available('gpt-x', 'OpenAI', { display_name: 'GPT X' }),
    available('bare', 'openai', { capabilities: undefined }),
  ];

  it('prefers the same provider, then the same model, then the id', () => {
    expect(routeModelInfo(null, models)).toBeUndefined();
    expect(routeModelLabel(modelRoute('gpt-x'), models)).toBe('GPT X');
    expect(routeModelLabel(modelRoute('gpt-x', 'azure'), models)).toBe('GPT X (router)');
    expect(routeModelLabel(modelRoute('bare'), models)).toBe('bare');
    expect(routeModelLabel(modelRoute('custom:1234/qwen'), models)).toBe('qwen');
    expect(routeModelLabel(null, models)).toBe(NO_MODEL);
  });

  it('counts the fallbacks and knows a route that always streams', () => {
    expect(fallbackCount(defaultRoute())).toBeNull();
    expect(fallbackCount(defaultRoute({ fallbacks: [modelRoute('a')] }))).toBe('+1 fallback');
    expect(fallbackCount(defaultRoute({ fallbacks: [modelRoute('a'), modelRoute('b')] }))).toBe(
      '+2 fallbacks',
    );
    expect(routeStreams(defaultRoute())).toBe(false);
    expect(routeStreams(defaultRoute({ responseMode: 'stream' }))).toBe(true);
  });

  it('knows a model that cannot stream', () => {
    expect(cannotStream(modelRoute('gpt-x'), { models })).toBe(false);
    expect(cannotStream(modelRoute('gpt-x', 'openrouter'), { models })).toBe(true);
    // Nothing says it can: a model without capabilities, or one the key cannot list.
    expect(cannotStream(modelRoute('bare'), { models })).toBe(true);
    expect(cannotStream(modelRoute('unknown'), { models })).toBe(true);
  });

  it('moves a fallback one place, and leaves the list alone at its ends', () => {
    const list = [modelRoute('a'), modelRoute('b'), modelRoute('c')];
    expect(moveFallback(list, 0, 1).map((route) => route.model)).toEqual(['b', 'a', 'c']);
    expect(moveFallback(list, 2, -1).map((route) => route.model)).toEqual(['a', 'c', 'b']);
    expect(moveFallback(list, 0, -1)).toEqual(list);
    expect(moveFallback(list, 2, 1)).toEqual(list);
    expect(moveFallback(list, 5, -1)).toEqual(list);
    expect(moveFallback(list, -1, 1)).toEqual(list);
    expect(moveFallback(list, 0, 1)).not.toBe(list);
  });
});

describe('the steps and their routes', () => {
  it('knows a Model step whose answer a step reads before it is sent', () => {
    const masking = createMaskingWorkflow();
    const model = masking.nodes.find((node) => node.id === 'model')!;
    expect(answerIsChecked(masking, model)).toBe(true);
    expect(answerIsChecked(masking, masking.nodes[0]!)).toBe(false);
    const plain = createDefaultWorkflow();
    expect(answerIsChecked(plain, plain.nodes[1]!)).toBe(false);
    // An output that names a step that is not there checks nothing.
    const dangling = { ...createInferenceNode('m'), outputs: { next: 'gone' } };
    expect(answerIsChecked(workflow([startNode('m'), dangling]), dangling)).toBe(false);
  });

  it('writes the Model steps of the default route before those of the custom routes', () => {
    const definition = createTierWorkflow([
      { id: 'tier-1', name: 'Premium', header_key: 'x-plan', header_value: 'premium' },
    ]);
    const laidOut = definition.nodes.map((node) => node.id);
    const tierStep = definition.nodes.find(
      (node) => node.type === 'inference' && node.source === 'tier',
    )!.id;
    const reversed = [
      'request',
      tierStep,
      ...laidOut.filter((id) => !['request', tierStep].includes(id)),
    ];
    const ordered = stepOrder(definition, reversed);
    const models = ordered.filter((id) => id === 'model' || id === tierStep);
    expect(models).toEqual(['model', tierStep]);
    // Everything else keeps its place, and ids of things that are not steps too.
    expect(ordered[0]).toBe('request');
    expect(stepOrder(definition, ['add:x', 'model', '__end'])).toEqual(['add:x', 'model', '__end']);
    expect(ordered).toHaveLength(reversed.length);
  });

  it('asks for another route on the steps whose custom tier is gone', () => {
    const definition = workflow([
      startNode('a'),
      { ...createInferenceNode('a', 'tier-1'), label: 'Premium model' },
      { ...createInferenceNode('b', 'tier-2'), label: '' },
      createInferenceNode('c'),
      { ...createInferenceNode('d'), source: 'tier' },
      createBlockNode('stop'),
    ]);
    // While the tiers of the key are not known, nothing is claimed.
    expect(routeIssues(definition, undefined)).toEqual([]);
    expect(routeIssues(definition, ['tier-1', 'tier-2'])).toEqual([]);
    expect(routeIssues(definition, ['tier-1'])).toEqual([
      {
        nodeId: 'b',
        port: null,
        code: 'missing_model',
        message: 'Model: its route no longer exists, choose another one',
      },
    ]);
    expect(routeIssues(definition, []).map((issue) => issue.message)).toEqual([
      'Premium model: its route no longer exists, choose another one',
      'Model: its route no longer exists, choose another one',
    ]);
  });
});
