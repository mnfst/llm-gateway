import { DataSource, Repository } from 'typeorm';
import type { Cache } from 'cache-manager';
import { TenantProvider } from '../entities/tenant-provider.entity';
import { AgentEnabledProvider } from '../entities/agent-enabled-provider.entity';
import { Agent } from '../entities/agent.entity';
import { TenantCacheService } from '../common/services/tenant-cache.service';
import { AgentListCacheService } from '../common/services/agent-list-cache.service';
import { IngestEventBusService } from '../common/services/ingest-event-bus.service';
import { AgentRecordingConfigService } from '../common/services/agent-recording-config.service';
import { TimeseriesQueriesService } from '../analytics/services/timeseries-queries.service';
import { AgentLifecycleService } from '../analytics/services/agent-lifecycle.service';
import { MessagesQueryService } from '../analytics/services/messages-query.service';
import { AutofixStatsService } from '../analytics/services/autofix-stats.service';
import { ApiKeyGeneratorService } from '../otlp/services/api-key.service';
import { ProviderService } from '../routing/routing-core/provider.service';
import { TierService } from '../routing/routing-core/tier.service';
import { SpecificityService } from '../routing/routing-core/specificity.service';
import { ResolveAgentService } from '../routing/routing-core/resolve-agent.service';
import { HeaderTierService } from '../routing/header-tiers/header-tier.service';
import { CustomProviderService } from '../routing/custom-provider/custom-provider.service';
import { AutofixService } from '../routing/autofix/autofix.service';
import { RouteModelParamsService } from '../routing/model-params/route-model-params.service';
import { ModelDiscoveryService } from '../model-discovery/model-discovery.service';
import { PricingSyncService } from '../database/pricing-sync.service';
import { ModelPricesService } from '../model-prices/model-prices.service';
import { TenantTagsService } from '../tags/tenant-tags.service';
import { ListViewsService } from '../list-views/list-views.service';
import { PageLayoutsService } from '../page-layouts/page-layouts.service';
import { RouteTestService } from '../routing/route-test/route-test.service';
import { WorkflowService } from '../routing/workflow/workflow.service';
import { WorkflowRunService } from '../routing/workflow/workflow-run.service';
import { WorkflowReviewService } from '../routing/workflow/workflow-review.service';
import { WorkflowRuntimeService } from '../routing/proxy/workflow-runtime.service';
import { GuardrailsService } from '../guardrails/guardrails.service';
import { GuardrailCheckService } from '../guardrails/guardrail-check.service';
import { ServiceCallGate } from '../guardrails/service-call-gate';

/**
 * What the workflow, guardrail and decision model tools call: the services of
 * the REST controllers (`workflow.controller.ts`, `guardrails.controller.ts`).
 */
export interface WorkflowToolDeps {
  workflow: WorkflowService;
  workflowRuns: WorkflowRunService;
  /** The answers held for a person: listed, never read or decided, by a tool. */
  workflowReviews: WorkflowReviewService;
  workflowRuntime: WorkflowRuntimeService;
  guardrails: GuardrailsService;
  guardrailChecks: GuardrailCheckService;
  /** The plan gate of every test that calls a connected service. */
  serviceGate: ServiceCallGate;
}

/**
 * The Manifest services the MCP tools call. Injected once and closed over by the
 * per-request server, so a tool reaches the exact behaviour the dashboard and
 * CLI do — this is the mutualization seam, and it is why no tool speaks HTTP.
 */
export interface McpToolDeps extends WorkflowToolDeps {
  dataSource: DataSource;
  tenantCache: TenantCacheService;
  cacheManager: Cache;
  agentListCache: AgentListCacheService;
  eventBus: IngestEventBusService;
  recording: AgentRecordingConfigService;
  timeseries: TimeseriesQueriesService;
  lifecycle: AgentLifecycleService;
  apiKeys: ApiKeyGeneratorService;
  autofixStats: AutofixStatsService;
  messages: MessagesQueryService;
  providers: ProviderService;
  tiers: TierService;
  specificity: SpecificityService;
  resolveAgent: ResolveAgentService;
  headerTiers: HeaderTierService;
  customProviders: CustomProviderService;
  autofix: AutofixService;
  routeModelParams: RouteModelParamsService;
  modelDiscovery: ModelDiscoveryService;
  pricingSync: PricingSyncService;
  modelPrices: ModelPricesService;
  tenantTags: TenantTagsService;
  listViews: ListViewsService;
  pageLayouts: PageLayoutsService;
  routeTest: RouteTestService;
  tenantProviderRepo: Repository<TenantProvider>;
  agentEnabledProviderRepo: Repository<AgentEnabledProvider>;
  agentRepo: Repository<Agent>;
}
