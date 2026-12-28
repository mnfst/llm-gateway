import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { AgentWorkflow } from '../entities/agent-workflow.entity';
import { GuardrailConnection } from '../entities/guardrail-connection.entity';
import { GuardrailCheckService } from './guardrail-check.service';
import { GuardrailsController } from './guardrails.controller';
import { GuardrailsService } from './guardrails.service';

/**
 * Guardrails from the market: the connections of a tenant, and the service
 * that calls one to check texts (used by the workflow engine).
 */
@Module({
  imports: [TypeOrmModule.forFeature([GuardrailConnection, AgentWorkflow])],
  controllers: [GuardrailsController],
  providers: [GuardrailsService, GuardrailCheckService],
  exports: [GuardrailsService, GuardrailCheckService],
})
export class GuardrailsModule {}
