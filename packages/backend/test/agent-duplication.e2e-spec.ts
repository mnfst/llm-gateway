import request from 'supertest';
import { INestApplication } from '@nestjs/common';
import { DataSource } from 'typeorm';
import { createTestApp, TEST_API_KEY, TEST_AGENT_ID, TEST_TENANT_ID } from './helpers';
import { TenantProvider } from '../src/entities/tenant-provider.entity';
import { CustomProvider } from '../src/entities/custom-provider.entity';
import { TierAssignment } from '../src/entities/tier-assignment.entity';
import { SpecificityAssignment } from '../src/entities/specificity-assignment.entity';
import { HeaderTier } from '../src/entities/header-tier.entity';
import { AgentModelParams } from '../src/entities/agent-model-params.entity';
import { Agent } from '../src/entities/agent.entity';
import { AgentApiKey } from '../src/entities/agent-api-key.entity';
import { AgentEnabledProvider } from '../src/entities/agent-enabled-provider.entity';

describe('Agent Duplication (e2e)', () => {
  let app: INestApplication;
  let ds: DataSource;
  const headers = { 'x-api-key': TEST_API_KEY };
  const sourceAgent = 'test-agent';

  beforeAll(async () => {
    app = await createTestApp();
    ds = app.get(DataSource);

    const now = new Date().toISOString();

    // Seed a global TenantProvider credential row.
    await ds.getRepository(TenantProvider).insert({
      id: 'up-e2e-1',
      tenant_id: TEST_TENANT_ID,
      created_by_user_id: 'test-user-001',
      agent_id: TEST_AGENT_ID,
      provider: 'anthropic',
      api_key_encrypted: 'enc-value',
      key_prefix: 'sk-ant',
      auth_type: 'api_key',
      label: 'Research key',
      priority: 2,
      region: null,
      is_active: true,
      connected_at: now,
      updated_at: now,
      cached_models: null,
      models_fetched_at: null,
    });

    // Enable the global provider for the source agent via agent_enabled_providers.
    await ds.getRepository(AgentEnabledProvider).insert({
      agent_id: TEST_AGENT_ID,
      tenant_provider_id: 'up-e2e-1',
    });

    await ds.getRepository(CustomProvider).insert({
      id: 'cp-e2e-1',
      tenant_id: TEST_TENANT_ID,
      created_by_user_id: 'test-user-001',
      name: 'custom-groq',
      base_url: 'https://api.groq.com/openai/v1',
      models: [{ model_name: 'llama-3.1-70b' }],
      created_at: now,
    });
    await ds.getRepository(TierAssignment).insert({
      id: 'ta-e2e-1',
      agent_id: TEST_AGENT_ID,
      tier: 'standard',
      override_route: {
        provider: 'anthropic',
        authType: 'api_key',
        model: 'anthropic/claude-opus-4-6',
      },
      auto_assigned_route: null,
      fallback_routes: [
        { provider: 'openai', authType: 'api_key', model: 'openai/gpt-4o-mini' },
      ],
      updated_at: now,
    });
    await ds.getRepository(SpecificityAssignment).insert({
      id: 'sa-e2e-1',
      agent_id: TEST_AGENT_ID,
      category: 'coding',
      is_active: true,
      override_route: {
        provider: 'anthropic',
        authType: 'api_key',
        model: 'anthropic/claude-opus-4-6',
      },
      auto_assigned_route: null,
      fallback_routes: null,
      updated_at: now,
    });
    await ds.getRepository(HeaderTier).insert({
      id: 'ht-e2e-1',
      tenant_id: TEST_TENANT_ID,
      agent_id: TEST_AGENT_ID,
      name: 'Premium',
      header_key: 'x-tier',
      header_value: 'premium',
      badge_color: 'indigo',
      override_route: { provider: 'anthropic', authType: 'api_key', model: 'claude-opus-4-6' },
    });
    // The second row was left behind by a deleted tier: the copy must not get it.
    for (const [id, tierId] of [
      ['mp-e2e-1', 'ht-e2e-1'],
      ['mp-e2e-2', 'deleted-tier'],
    ]) {
      await ds.query(
        `INSERT INTO "agent_model_params"
           ("id", "agent_id", "scope_key", "provider", "auth_type", "model_name", "params")
         VALUES ($1, $2, $3, 'anthropic', 'api_key', 'claude-opus-4-6', '{"temperature": 0}')`,
        [id, TEST_AGENT_ID, `header:${tierId}`],
      );
    }
    await ds
      .getRepository(Agent)
      .update(TEST_AGENT_ID, { autofix_enabled: false, record_messages: false });
  });

  afterAll(async () => {
    await app?.close();
  });

  it('GET /agents/:name/duplicate-preview returns counts + suggested name', async () => {
    const res = await request(app.getHttpServer())
      .get(`/api/v1/agents/${sourceAgent}/duplicate-preview`)
      .set(headers)
      .expect(200);

    // providers = count of agent_enabled_providers rows for the source agent (1 row for up-e2e-1)
    expect(res.body.copied).toEqual({
      providers: 1,
      tierAssignments: 1,
      specificityAssignments: 1,
      headerTiers: 1,
      modelParams: 1,
      tags: 0,
    });
    expect(res.body.suggested_name).toBe('test-agent-copy');
  });

  it('GET /agents/:name/duplicate-preview returns 404 for missing source', async () => {
    await request(app.getHttpServer())
      .get('/api/v1/agents/does-not-exist/duplicate-preview')
      .set(headers)
      .expect(404);
  });

  it('POST /agents/:name/duplicate copies enabled-provider rows to a new agent (providers are tenant-global, not cloned)', async () => {
    const res = await request(app.getHttpServer())
      .post(`/api/v1/agents/${sourceAgent}/duplicate`)
      .set(headers)
      .send({ name: 'test-agent-copy' })
      .expect(201);

    expect(res.body.agent.name).toBe('test-agent-copy');
    expect(res.body.apiKey).toMatch(/^mnfst_/);
    // providers = 1 row copied (the global anthropic row gets a new enabled-provider row, not a clone)
    expect(res.body.copied).toEqual({
      providers: 1,
      tierAssignments: 1,
      specificityAssignments: 1,
      headerTiers: 1,
      modelParams: 1,
      tags: 0,
    });

    const newAgent = await ds.getRepository(Agent).findOne({
      where: { id: res.body.agent.id },
    });
    expect(newAgent).toBeTruthy();
    expect(newAgent!.tenant_id).toBe(TEST_TENANT_ID);
    expect(newAgent!.name).toBe('test-agent-copy');
    expect(newAgent!.autofix_enabled).toBe(false);
    expect(newAgent!.record_messages).toBe(false);

    const apiKey = await ds.getRepository(AgentApiKey).findOne({
      where: { agent_id: res.body.agent.id },
    });
    expect(apiKey).toBeTruthy();
    expect(apiKey!.agent_id).not.toBe(TEST_AGENT_ID);

    // Global provider: the original credential row is NOT cloned under the new agent_id.
    // Only one tenant_providers row exists for 'anthropic' — the original up-e2e-1.
    const allAnthropicProviders = await ds
      .getRepository(TenantProvider)
      .find({ where: { provider: 'anthropic' } });
    expect(allAnthropicProviders).toHaveLength(1);
    expect(allAnthropicProviders[0].id).toBe('up-e2e-1');

    // The new agent gets an agent_enabled_providers row pointing at the original row.
    const newGrants = await ds
      .getRepository(AgentEnabledProvider)
      .find({ where: { agent_id: res.body.agent.id } });
    expect(newGrants).toHaveLength(1);
    expect(newGrants[0].tenant_provider_id).toBe('up-e2e-1');

    // Custom providers are tenant-global: no new CustomProvider row was created —
    // still exactly one for this tenant.
    const allCustom = await ds
      .getRepository(CustomProvider)
      .find({ where: { tenant_id: TEST_TENANT_ID } });
    expect(allCustom).toHaveLength(1);
    expect(allCustom[0].id).toBe('cp-e2e-1');

    const newTiers = await ds
      .getRepository(TierAssignment)
      .find({ where: { agent_id: res.body.agent.id } });
    expect(newTiers).toHaveLength(1);
    expect(newTiers[0].tier).toBe('standard');
    expect(newTiers[0].override_route?.model).toBe('anthropic/claude-opus-4-6');

    const newSpec = await ds
      .getRepository(SpecificityAssignment)
      .find({ where: { agent_id: res.body.agent.id } });
    expect(newSpec).toHaveLength(1);
    expect(newSpec[0].category).toBe('coding');

    const newHeaderTiers = await ds
      .getRepository(HeaderTier)
      .find({ where: { agent_id: res.body.agent.id } });
    expect(newHeaderTiers).toHaveLength(1);
    expect(newHeaderTiers[0].header_value).toBe('premium');
    const newParams = await ds
      .getRepository(AgentModelParams)
      .find({ where: { agent_id: res.body.agent.id } });
    expect(newParams.map((p) => p.scope_key)).toEqual([`header:${newHeaderTiers[0].id}`]);
  });

  it('POST /agents/:name/duplicate copies a custom provider enablement verbatim (shared row, not re-credentialed)', async () => {
    // Custom providers are tenant-global. Their agent_enabled_providers row is copied
    // verbatim pointing at the SAME tenant_providers row — no new CustomProvider row,
    // no new TenantProvider row.
    const now = new Date().toISOString();
    const srcAgentId = 'src-remap-agent';
    await ds.getRepository(Agent).insert({
      id: srcAgentId,
      name: 'remap-source',
      display_name: 'Remap Source',
      is_active: true,
      tenant_id: TEST_TENANT_ID,
    });
    await ds.getRepository(AgentApiKey).insert({
      id: 'ak-remap',
      key: 'enc-placeholder',
      key_hash: 'hash-remap',
      key_prefix: 'mnfst_remap',
      label: 'remap key',
      tenant_id: TEST_TENANT_ID,
      agent_id: srcAgentId,
      is_active: true,
    });

    // A custom provider row (user-global in the new model).
    await ds.getRepository(CustomProvider).insert({
      id: 'cp-lmstudio-e2e',
      tenant_id: TEST_TENANT_ID,
      created_by_user_id: 'test-user-001',
      name: 'LM Studio',
      base_url: 'http://localhost:1234/v1',
      api_kind: 'openai',
      models: [{ model_name: 'nvidia/nemotron' }],
      created_at: now,
    });

    // TenantProvider companion row for the LM Studio custom provider.
    await ds.getRepository(TenantProvider).insert({
      id: 'up-lmstudio-e2e',
      tenant_id: TEST_TENANT_ID,
      created_by_user_id: 'test-user-001',
      agent_id: srcAgentId,
      provider: 'custom:cp-lmstudio-e2e',
      api_key_encrypted: null,
      key_prefix: null,
      auth_type: 'local',
      region: null,
      is_active: true,
      connected_at: now,
      updated_at: now,
      cached_models: null,
      models_fetched_at: null,
    });

    // A regular global provider enabled alongside the custom one.
    await ds.getRepository(TenantProvider).insert({
      id: 'up-ollama-e2e',
      tenant_id: TEST_TENANT_ID,
      created_by_user_id: 'test-user-001',
      agent_id: srcAgentId,
      provider: 'ollama',
      api_key_encrypted: null,
      key_prefix: null,
      auth_type: 'local',
      region: null,
      is_active: true,
      connected_at: now,
      updated_at: now,
      cached_models: null,
      models_fetched_at: null,
    });

    // Enable both providers for the source agent.
    await ds.getRepository(AgentEnabledProvider).insert([
      { agent_id: srcAgentId, tenant_provider_id: 'up-lmstudio-e2e' },
      { agent_id: srcAgentId, tenant_provider_id: 'up-ollama-e2e' },
    ]);

    const res = await request(app.getHttpServer())
      .post('/api/v1/agents/remap-source/duplicate')
      .set(headers)
      .send({ name: 'remap-copy' })
      .expect(201);

    const newAgentId = res.body.agent.id;

    // 2 enabled-provider rows copied verbatim — same tenant_provider_id values as the source.
    const newGrants = await ds
      .getRepository(AgentEnabledProvider)
      .find({ where: { agent_id: newAgentId } });
    expect(newGrants).toHaveLength(2);

    const lmsGrant = newGrants.find((g) => g.tenant_provider_id === 'up-lmstudio-e2e');
    expect(lmsGrant).toBeDefined();

    const ollamaGrant = newGrants.find((g) => g.tenant_provider_id === 'up-ollama-e2e');
    expect(ollamaGrant).toBeDefined();

    // Custom providers are tenant-global: the original row is NOT cloned.
    // The user still has exactly the same custom providers as before duplication.
    const lmsCustom = await ds
      .getRepository(CustomProvider)
      .findOne({ where: { id: 'cp-lmstudio-e2e' } });
    expect(lmsCustom).toBeTruthy();
    expect(lmsCustom!.id).toBe('cp-lmstudio-e2e');

    // No new TenantProvider rows cloned for the new agent.
    const newTenantProviders = await ds
      .getRepository(TenantProvider)
      .find({ where: { agent_id: newAgentId } });
    expect(newTenantProviders).toHaveLength(0);

    // Summary reflects 2 enabled-provider rows copied.
    expect(res.body.copied.providers).toBe(2);
  });

  it('POST /agents/:name/duplicate returns 409 when target name already exists', async () => {
    await request(app.getHttpServer())
      .post(`/api/v1/agents/${sourceAgent}/duplicate`)
      .set(headers)
      .send({ name: 'test-agent-copy' })
      .expect(409);
  });

  it('POST /agents/:name/duplicate returns 404 when source does not exist', async () => {
    await request(app.getHttpServer())
      .post('/api/v1/agents/missing/duplicate')
      .set(headers)
      .send({ name: 'anything' })
      .expect(404);
  });

  it('POST /agents/:name/duplicate rejects invalid names', async () => {
    await request(app.getHttpServer())
      .post(`/api/v1/agents/${sourceAgent}/duplicate`)
      .set(headers)
      .send({ name: '!!!' })
      .expect(400);
  });
});
