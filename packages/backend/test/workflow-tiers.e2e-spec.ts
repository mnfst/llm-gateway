/**
 * Custom tiers and the workflow of a key, on real requests. A key without a
 * saved workflow routes by header as it always did; once the workflow is
 * saved, its If steps decide, and the custom tiers follow what it says.
 */
import { INestApplication } from '@nestjs/common';
import { DataSource } from 'typeorm';
import type { WorkflowDefinition, WorkflowNode, WorkflowState } from 'manifest-shared';
import { TEST_AGENT_ID, TEST_TENANT_ID } from './helpers';
import {
  AGENT_NAME,
  Outside,
  StubCall,
  block,
  bootWorkflowApp,
  caller,
  clearTraffic,
  closeApp,
  deleteWorkflow,
  forgetRouting,
  owner,
  runResults,
  saveWorkflow,
  says,
  start,
  stubProvider,
  workflow,
} from './workflow-helpers';
import { ModelDiscoveryService } from '../src/model-discovery/model-discovery.service';

const WORKFLOW = `/api/v1/routing/${AGENT_NAME}/workflow`;
const TIERS = `/api/v1/routing/${AGENT_NAME}/header-tiers`;
const DEFAULT = 'gpt-4o-mini';

interface Tier {
  id: string;
  name: string;
  header_key: string;
  header_value: string;
  enabled: boolean;
}
type Rule = { id: string; label: string; key: string; value: string };

let app: INestApplication;
let ds: DataSource;
let provider: { calls: StubCall[] };
const outside = new Outside();
const tiers: Record<string, Tier> = {};

/** The key's provider also offers these models, so a custom tier can use them. */
async function offerModels(...ids: string[]): Promise<void> {
  // The column holds the list as text.
  const [row] = await ds.query<Array<{ cached_models: string }>>(
    `SELECT cached_models::text FROM tenant_providers WHERE tenant_id = $1 AND provider = 'openai'`,
    [TEST_TENANT_ID],
  );
  const [known] = JSON.parse(row.cached_models) as Array<{ id: string }>;
  const models = [known, ...ids.map((id) => ({ ...known, id, displayName: id }))];
  await ds.query(
    `UPDATE tenant_providers SET cached_models = $1 WHERE tenant_id = $2 AND provider = 'openai'`,
    [JSON.stringify(models), TEST_TENANT_ID],
  );
  app.get(ModelDiscoveryService).invalidate(TEST_AGENT_ID);
  forgetRouting(app);
}

/** A custom tier made through the API, as the dashboard, the CLI and MCP make one. */
async function createTier(name: string, value: string, model?: string, enabled?: boolean) {
  const res = await owner(app, 'post', TIERS)
    .send({ name, header_key: 'x-plan', header_value: value, badge_color: 'indigo', enabled })
    .expect(201);
  tiers[name] = res.body as Tier;
  if (model) {
    const route = { provider: 'openai', authType: 'api_key', model };
    await owner(app, 'put', `${TIERS}/${res.body.id}/override`).send({ model, route }).expect(200);
  }
  return res.body as Tier;
}

const listTiers = async (): Promise<Tier[]> => (await owner(app, 'get', TIERS).expect(200)).body;
const tierNamed = async (name: string) => (await listTiers()).find((tier) => tier.name === name);
const readWorkflow = async (): Promise<WorkflowState> =>
  (await owner(app, 'get', WORKFLOW).expect(200)).body;

/** The branches of the workflow that lead to a custom tier, as `label key=value -> tier id`. */
function branches(definition: WorkflowDefinition): string[] {
  const byId = new Map(definition.nodes.map((node) => [node.id, node]));
  return definition.nodes.flatMap((node) => {
    if (node.type !== 'condition') return [];
    return (node.rules as Rule[]).map((rule) => {
      const target = byId.get(node.outputs[rule.id] ?? '') as WorkflowNode & { tier?: string };
      return `${rule.label} ${rule.key}=${rule.value} -> ${target?.tier}`;
    });
  });
}
const branchOf = (name: string, value: string) => `${name} x-plan=${value} -> ${tiers[name].id}`;

/** One request with this `x-plan` header: the model the provider was asked for, and why. */
async function reach(plan?: string, bodyModel = 'auto') {
  const headers = plan ? { 'x-plan': plan } : undefined;
  const res = await caller(app, says('hello', { model: bodyModel }), { headers }).expect(200);
  return {
    model: provider.calls.at(-1)?.body.model,
    reason: res.headers['x-manifest-reason'],
    path: res.headers['x-manifest-workflow-path'] as string | undefined,
  };
}

beforeAll(async () => {
  ({ app, ds } = await bootWorkflowApp());
  provider = stubProvider(outside);
  outside.install();
  await offerModels('gpt-4o', 'gpt-4.1', 'gpt-4.1-mini');
  await createTier('Premium', 'premium', 'gpt-4o');
  await createTier('Batch', 'batch', 'gpt-4.1');
  await createTier('Paused', 'paused', 'gpt-4.1-mini', false);
}, 60000);

afterAll(async () => {
  outside.restore();
  await closeApp(app);
});

beforeEach(async () => {
  await clearTraffic(ds);
  provider.calls.length = 0;
});

describe('(a) A key with custom tiers and no saved workflow', () => {
  it('routes by header as before, without running a workflow', async () => {
    expect(await reach('premium')).toEqual({ model: 'gpt-4o', reason: 'header-match' });
    expect(await reach('batch')).toEqual({ model: 'gpt-4.1', reason: 'header-match' });
    // A tier that is switched off, and a request without the header: the default route.
    expect((await reach('paused')).model).toBe(DEFAULT);
    expect((await reach()).model).toBe(DEFAULT);
    expect(await runResults(ds)).toEqual([]);
  });

  it('shows an If step with one branch per tier that is switched on, in their order', async () => {
    const state = await readWorkflow();

    expect(state).toMatchObject({ saved: false, issues: [], updated_at: null });
    expect(branches(state.definition)).toEqual([
      branchOf('Premium', 'premium'),
      branchOf('Batch', 'batch'),
    ]);
  });
});

describe('(b) Once that workflow is saved unchanged', () => {
  beforeAll(async () => {
    const { definition } = await readWorkflow();
    await owner(app, 'put', WORKFLOW).send({ definition, updated_at: null }).expect(200);
  });

  it('sends the same requests to the same models, through the workflow', async () => {
    const premium = await reach('premium');
    expect(premium).toMatchObject({ model: 'gpt-4o', reason: 'header-match' });
    expect(premium.path).toBe('request>route-1:b1>tier-1');
    expect(await reach('batch')).toMatchObject({ model: 'gpt-4.1', reason: 'header-match' });
    expect((await reach('paused')).model).toBe(DEFAULT);
    const plain = await reach();
    expect(plain.model).toBe(DEFAULT);
    expect(plain.path).toBe('request>route-1:else>model');
  });

  it('lets a custom tier outrank the model of the body, which the default route follows', async () => {
    expect((await reach('premium', 'gpt-4.1-mini')).model).toBe('gpt-4o');
    expect((await reach(undefined, 'gpt-4.1-mini')).model).toBe('gpt-4.1-mini');
  });

  it('leaves the custom tiers as they were', async () => {
    expect(await listTiers()).toMatchObject([
      { name: 'Premium', header_key: 'x-plan', header_value: 'premium', enabled: true },
      { name: 'Batch', header_key: 'x-plan', header_value: 'batch', enabled: true },
      { name: 'Paused', header_key: 'x-plan', header_value: 'paused', enabled: false },
    ]);
  });
});

describe('(c) A branch changed on the canvas', () => {
  it('routes on the new header value only, and the tier shows its new trigger', async () => {
    const { definition } = await readWorkflow();
    const nodes = definition.nodes.map((node) =>
      node.type === 'condition'
        ? {
            ...node,
            rules: node.rules.map((r) => (r.value === 'premium' ? { ...r, value: 'gold' } : r)),
          }
        : node,
    );
    await saveWorkflow(app, { ...definition, nodes });

    expect((await reach('premium')).model).toBe(DEFAULT);
    expect(await reach('gold')).toMatchObject({ model: 'gpt-4o', reason: 'header-match' });
    expect(await tierNamed('Premium')).toMatchObject({ header_value: 'gold', enabled: true });
  });

  it('follows a trigger changed on the tier, and a tier switched off and on', async () => {
    const batch = `${TIERS}/${tiers.Batch.id}`;
    await owner(app, 'put', batch).send({ header_value: 'nightly' }).expect(200);
    expect((await reach('batch')).model).toBe(DEFAULT);
    expect((await reach('nightly')).model).toBe('gpt-4.1');

    await owner(app, 'patch', `${batch}/toggle`).send({ enabled: false }).expect(200);
    expect(branches((await readWorkflow()).definition)).toEqual([branchOf('Premium', 'gold')]);
    expect((await reach('nightly')).model).toBe(DEFAULT);

    await owner(app, 'patch', `${batch}/toggle`).send({ enabled: true }).expect(200);
    expect(branches((await readWorkflow()).definition)).toEqual([
      branchOf('Premium', 'gold'),
      branchOf('Batch', 'nightly'),
    ]);
    expect((await reach('nightly')).model).toBe('gpt-4.1');
  });
});

describe('(d) A tier created through the API on a key with a saved workflow', () => {
  it('gets its branch and routes, and loses the branch when it is deleted', async () => {
    const before = await readWorkflow();
    const vision = await createTier('Vision', 'vision', 'gpt-4.1-mini');

    const after = await readWorkflow();
    expect(after).toMatchObject({ saved: true, issues: [] });
    expect(after.updated_at).not.toBe(before.updated_at);
    expect(branches(after.definition)).toContain(branchOf('Vision', 'vision'));
    expect(await reach('vision')).toMatchObject({ model: 'gpt-4.1-mini', reason: 'header-match' });

    await owner(app, 'delete', `${TIERS}/${vision.id}`).expect(200);

    const gone = await readWorkflow();
    expect(gone.issues).toEqual([]);
    expect(JSON.stringify(gone.definition)).not.toContain(vision.id);
    expect(branches(gone.definition)).toEqual(branches(before.definition));
    expect((await reach('vision')).model).toBe(DEFAULT);
  });

  it('gets no branch when it is created switched off', async () => {
    const before = await readWorkflow();
    await createTier('Later', 'later', 'gpt-4.1-mini', false);

    expect(await readWorkflow()).toEqual(before);
    expect((await reach('later')).model).toBe(DEFAULT);
  });
});

describe('(e) Deleting the saved workflow', () => {
  it('brings back the workflow worked out from the tiers, and routing by header', async () => {
    await deleteWorkflow(app);

    const state = await readWorkflow();
    expect(state).toMatchObject({ saved: false, issues: [], updated_at: null });
    expect(branches(state.definition)).toEqual([
      branchOf('Premium', 'gold'),
      branchOf('Batch', 'nightly'),
    ]);
    const gold = await reach('gold');
    expect(gold).toEqual({ model: 'gpt-4o', reason: 'header-match' });
    expect((await reach('nightly')).model).toBe('gpt-4.1');
    expect(await runResults(ds)).toEqual([]);
  });
});

describe('A workflow with no step on the default route', () => {
  it('switches off the tiers it does not use, and refuses a new tier it cannot place', async () => {
    await saveWorkflow(app, workflow(start('stop'), block('stop', 'No.')));
    expect((await listTiers()).filter((tier) => tier.enabled)).toEqual([]);
    const count = (await listTiers()).length;

    const res = await owner(app, 'post', TIERS)
      .send({ name: 'Extra', header_key: 'x-plan', header_value: 'extra', badge_color: 'indigo' })
      .expect(409);

    expect(res.body.message).toBe(
      'This route could not be added to the workflow of the key. ' +
        'Create it switched off, then place it on the Routing tab.',
    );
    expect(await listTiers()).toHaveLength(count);
    await owner(app, 'patch', `${TIERS}/${tiers.Batch.id}/toggle`)
      .send({ enabled: true })
      .expect(409);
    expect(await tierNamed('Batch')).toMatchObject({ enabled: false });
  });
});
