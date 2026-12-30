import { DecisionsController } from '../../guardrails/decisions/decisions.controller';
import { GuardrailsModule } from '../../guardrails/guardrails.module';
import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { AgentMessage } from '../../entities/agent-message.entity';
import { CustomProvider } from '../../entities/custom-provider.entity';
import { ReasoningContentCacheEntry } from '../../entities/reasoning-content-cache-entry.entity';
import { RoutingCoreModule } from '../routing-core/routing-core.module';
import { ModelPricesModule } from '../../model-prices/model-prices.module';
import { ModelDiscoveryModule } from '../../model-discovery/model-discovery.module';
import { NotificationsModule } from '../../notifications/notifications.module';
import { OtlpModule } from '../../otlp/otlp.module';
import { OAuthModule } from '../oauth/oauth.module';
import { ResolveModule } from '../resolve/resolve.module';
import { CustomProviderModule } from '../custom-provider/custom-provider.module';
import { HeaderTiersModule } from '../header-tiers/header-tiers.module';
import { BillingModule } from '../../billing/billing.module';
import { AutofixModule } from '../autofix/autofix.module';
import { WorkflowModule } from '../workflow/workflow.module';
import { ProxyController } from './proxy.controller';
import { ProxyService } from './proxy.service';
import { ProxyFallbackService } from './proxy-fallback.service';
import { ProviderClient } from './provider-client';
import { ProxyRateLimiter } from './proxy-rate-limiter';
import { ProxyMessageRecorder } from './proxy-message-recorder';
import { SessionMomentumService } from './session-momentum.service';
import { CopilotTokenService } from './copilot-token.service';
import { ThoughtSignatureCache } from './thought-signature-cache';
import { ThinkingBlockCache } from './thinking-block-cache';
import { ReasoningContentCache } from './reasoning-content-cache';
import { ModelsDevReasoningCatalog } from './reasoning-model-catalog';
import { ReasoningEffortSupport } from './reasoning-effort-support';
import { CodexSessionAffinity } from './codex-session-affinity';
import { AttemptRecordingService } from './attempt-recording.service';
import { AutoRouteCandidatesService } from './auto-route-candidates.service';
import { WorkflowRuntimeService } from './workflow-runtime.service';
import { WorkflowReviewCallerController } from './workflow-review-caller.controller';

@Module({
  imports: [
    TypeOrmModule.forFeature([AgentMessage, CustomProvider, ReasoningContentCacheEntry]),
    RoutingCoreModule,
    ModelPricesModule,
    ModelDiscoveryModule,
    NotificationsModule,
    OtlpModule,
    OAuthModule,
    ResolveModule,
    CustomProviderModule,
    HeaderTiersModule,
    BillingModule,
    AutofixModule,
    GuardrailsModule,
    WorkflowModule,
  ],
  controllers: [ProxyController, WorkflowReviewCallerController, DecisionsController],
  providers: [
    ProxyService,
    ProxyFallbackService,
    ProviderClient,
    ProxyRateLimiter,
    ProxyMessageRecorder,
    SessionMomentumService,
    CopilotTokenService,
    ThoughtSignatureCache,
    ThinkingBlockCache,
    ReasoningContentCache,
    ModelsDevReasoningCatalog,
    ReasoningEffortSupport,
    CodexSessionAffinity,
    AttemptRecordingService,
    AutoRouteCandidatesService,
    WorkflowRuntimeService,
  ],
  exports: [ProviderClient, WorkflowRuntimeService],
})
export class ProxyModule {}
