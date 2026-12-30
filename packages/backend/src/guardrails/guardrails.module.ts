import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { BillingModule } from '../billing/billing.module';
import { AgentWorkflow } from '../entities/agent-workflow.entity';
import { GuardrailConnection } from '../entities/guardrail-connection.entity';
import { OtlpModule } from '../otlp/otlp.module';
import { DecisionService } from './decisions/decision.service';
import { DecisionsController } from './decisions/decisions.controller';
import { GuardrailCheckService } from './guardrail-check.service';
import { GuardrailsController } from './guardrails.controller';
import { GuardrailsService } from './guardrails.service';

/**
 * Guardrails and decision models from the market: the connections of a
 * tenant, the services that call one (used by the workflow engine), and
 * `POST /v1/decisions`, which the agent key guard of `OtlpModule` protects.
 */
@Module({
  imports: [
    TypeOrmModule.forFeature([GuardrailConnection, AgentWorkflow]),
    OtlpModule,
    BillingModule,
  ],
  controllers: [GuardrailsController, DecisionsController],
  providers: [GuardrailsService, GuardrailCheckService, DecisionService],
  exports: [GuardrailsService, GuardrailCheckService, DecisionService],
})
export class GuardrailsModule {}
