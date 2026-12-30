import {
  createClassifierNode,
  createDefaultWorkflow,
  createGuardNode,
  createInferenceNode,
  type ModelRoute,
  type WorkflowDefinition,
  type WorkflowGuardNode,
  type WorkflowNode,
} from 'manifest-shared';
import type { DiscoveredModel } from '../../../model-discovery/model-fetcher';
import { canonicalRoute, canonicalizeWorkflowRoutes, workflowHasRoutes } from '../workflow-routes';

const discovered = (over: Partial<DiscoveredModel>): DiscoveredModel => ({
  id: 'gpt-4o',
  displayName: 'GPT-4o',
  provider: 'openai',
  contextWindow: 128000,
  inputPricePerToken: null,
  outputPricePerToken: null,
  capabilityReasoning: false,
  capabilityCode: false,
  qualityScore: 4,
  authType: 'api_key',
  ...over,
});
const models = [
  discovered({}),
  discovered({ id: 'custom:abc/qwen', provider: 'custom:abc', providerAlias: 'gateway' }),
];
/** The name `/v1/models` publishes for the custom model, as a caller would send it. */
const published: ModelRoute = {
  provider: 'custom:abc',
  authType: 'api_key',
  model: 'gateway/qwen',
};
const stored: ModelRoute = {
  provider: 'custom:abc',
  authType: 'api_key',
  model: 'custom:abc/qwen',
  keyLabel: null,
};
const unknown: ModelRoute = { provider: 'mistral', authType: 'api_key', model: 'shieldstral' };

const guardWithAi = (route: ModelRoute | null): WorkflowGuardNode => ({
  ...createGuardNode('guard'),
  ai: { route, kinds: ['person'], timeoutMs: 1000, onError: 'block' },
});
const withNodes = (...nodes: WorkflowNode[]): WorkflowDefinition => {
  const base = createDefaultWorkflow();
  return { ...base, nodes: [...base.nodes, ...nodes] };
};

describe('canonicalRoute', () => {
  it('stores the internal model id, whichever published name the caller used', () => {
    expect(canonicalRoute(published, models)).toEqual(stored);
  });

  it('keeps the connection a route is pinned to', () => {
    const pinned = { ...published, keyLabel: 'Work' };
    expect(canonicalRoute(pinned, models)).toEqual({ ...stored, keyLabel: 'Work' });
  });

  it('keeps a route discovery does not know as given, with an explicit empty pin', () => {
    expect(canonicalRoute(unknown, models)).toEqual({ ...unknown, keyLabel: null });
    expect(canonicalRoute({ ...unknown, keyLabel: 'Lab' }, [])).toEqual({
      ...unknown,
      keyLabel: 'Lab',
    });
  });

  it('does not move a route to another auth type of the same model', () => {
    const subscription: ModelRoute = {
      provider: 'openai',
      authType: 'subscription',
      model: 'gpt-4o',
    };
    expect(canonicalRoute(subscription, models)).toEqual({ ...subscription, keyLabel: null });
  });
});

describe('canonicalizeWorkflowRoutes', () => {
  it('canonicalizes the route of every step that names a model', () => {
    const definition = withNodes(
      { ...createClassifierNode('check'), route: published },
      createInferenceNode('private', published),
      guardWithAi(published),
    );
    const byId = new Map(
      canonicalizeWorkflowRoutes(definition, models).nodes.map((node) => [node.id, node]),
    );
    expect(byId.get('check')).toMatchObject({ type: 'classifier', route: stored });
    expect(byId.get('private')).toMatchObject({
      type: 'inference',
      source: 'model',
      route: stored,
    });
    expect(byId.get('guard')).toMatchObject({
      ai: { route: stored, kinds: ['person'], timeoutMs: 1000, onError: 'block' },
    });
  });

  it('returns a copy: the draft that was sent is not changed', () => {
    const check = { ...createClassifierNode('check'), route: published };
    const definition = withNodes(check);
    const canonical = canonicalizeWorkflowRoutes(definition, models);
    expect(canonical).not.toBe(definition);
    expect(check.route).toBe(published);
    expect(definition.nodes).toHaveLength(canonical.nodes.length);
  });

  it('leaves the steps without a model as they are', () => {
    const definition = withNodes(
      createClassifierNode('check'),
      createGuardNode('patterns'),
      guardWithAi(null),
    );
    const canonical = canonicalizeWorkflowRoutes(definition, models);
    canonical.nodes.forEach((node, index) => expect(node).toBe(definition.nodes[index]));
  });
});

describe('workflowHasRoutes', () => {
  it.each([
    ['an AI check', { ...createClassifierNode('check'), route: unknown }],
    ['a model step', createInferenceNode('private', unknown)],
    ['a guardrail that detects with a model', guardWithAi(unknown)],
  ])('is true when %s names a model', (_, node) => {
    expect(workflowHasRoutes(withNodes(node))).toBe(true);
  });

  it('is false when no step names a model, so discovery is not read', () => {
    expect(workflowHasRoutes(createDefaultWorkflow())).toBe(false);
    expect(
      workflowHasRoutes(
        withNodes(createClassifierNode('check'), createGuardNode('patterns'), guardWithAi(null)),
      ),
    ).toBe(false);
  });
});
