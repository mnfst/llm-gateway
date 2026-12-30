import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { AgentWorkflow } from '../../entities/agent-workflow.entity';
import { WorkflowRun } from '../../entities/workflow-run.entity';
import { WorkflowReview } from '../../entities/workflow-review.entity';
import { GuardrailsModule } from '../../guardrails/guardrails.module';
import { ModelDiscoveryModule } from '../../model-discovery/model-discovery.module';
import { RoutingCoreModule } from '../routing-core/routing-core.module';
import { WorkflowService } from './workflow.service';
import { WorkflowRunService } from './workflow-run.service';
import { WorkflowRunRetentionService } from './workflow-run-retention.service';
import { WorkflowReviewService } from './workflow-review.service';
import { WorkflowReviewRetentionService } from './workflow-review-retention.service';

/**
 * Request workflows: storage, validation, the run history, the answers held
 * for a person, and the retention of both. The engine that
 * calls a provider lives with the proxy (WorkflowRuntimeService), so this
 * module stays free of any proxy dependency.
 */
@Module({
  imports: [
    TypeOrmModule.forFeature([AgentWorkflow, WorkflowRun, WorkflowReview]),
    RoutingCoreModule,
    ModelDiscoveryModule,
    GuardrailsModule,
  ],
  providers: [
    WorkflowService,
    WorkflowRunService,
    WorkflowRunRetentionService,
    WorkflowReviewService,
    WorkflowReviewRetentionService,
  ],
  exports: [WorkflowService, WorkflowRunService, WorkflowReviewService],
})
export class WorkflowModule {}
