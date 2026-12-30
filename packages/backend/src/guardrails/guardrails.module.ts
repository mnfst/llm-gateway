import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { BillingModule } from '../billing/billing.module';
import { AgentWorkflow } from '../entities/agent-workflow.entity';
import { GuardrailConnection } from '../entities/guardrail-connection.entity';
import { RoutingCoreModule } from '../routing/routing-core/routing-core.module';
import { DecisionService } from './decisions/decision.service';
import { GuardrailCheckService } from './guardrail-check.service';
import { GuardrailConnectionStore } from './guardrail-connection-store';
import { GuardrailsController } from './guardrails.controller';
import { GuardrailsService } from './guardrails.service';
import { ServiceCallGate } from './service-call-gate';

/**
 * Guardrails and decision models from the market: the connections of a
 * tenant and the services that call one (used by the workflow engine).
 * `POST /v1/decisions` (`decisions/decisions.controller.ts`) is declared in
 * `ProxyModule`: it is admitted by the proxy's rate limiter and recorder, and
 * `ProxyModule` imports this module, so this one cannot import it back.
 */
@Module({
  imports: [
    TypeOrmModule.forFeature([GuardrailConnection, AgentWorkflow]),
    BillingModule,
    RoutingCoreModule,
  ],
  controllers: [GuardrailsController],
  providers: [
    GuardrailsService,
    GuardrailCheckService,
    DecisionService,
    GuardrailConnectionStore,
    ServiceCallGate,
  ],
  exports: [GuardrailsService, GuardrailCheckService, DecisionService, ServiceCallGate],
})
export class GuardrailsModule {}
