import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { AgentWorkflow } from '../../entities/agent-workflow.entity';
import { WorkflowRun } from '../../entities/workflow-run.entity';
import { GuardrailsModule } from '../../guardrails/guardrails.module';
import { ModelDiscoveryModule } from '../../model-discovery/model-discovery.module';
import { RoutingCoreModule } from '../routing-core/routing-core.module';
import { WorkflowService } from './workflow.service';
import { WorkflowRunService } from './workflow-run.service';

/**
 * Request workflows: storage, validation and the run history. The engine that
 * calls a provider lives with the proxy (WorkflowRuntimeService), so this
 * module stays free of any proxy dependency.
 */
@Module({
  imports: [
    TypeOrmModule.forFeature([AgentWorkflow, WorkflowRun]),
    RoutingCoreModule,
    ModelDiscoveryModule,
    GuardrailsModule,
  ],
  providers: [WorkflowService, WorkflowRunService],
  exports: [WorkflowService, WorkflowRunService],
})
export class WorkflowModule {}
