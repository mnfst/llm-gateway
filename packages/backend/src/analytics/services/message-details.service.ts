import { Injectable, Logger, NotFoundException, Optional } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { AgentMessage } from '../../entities/agent-message.entity';
import type { CallerAttribution } from '../../routing/proxy/caller-classifier';
import type { PhoenixExplanation, PhoenixOperation } from '../../routing/autofix/phoenix.types';
import type { AutofixStatus, Tags, RequestParamDefaults } from 'manifest-shared';
import { ManifestRequest } from '../../entities/request.entity';
import type { RecordingResponseBody } from '../../routing/proxy/attempt-recording.types';
import { RequestRecordingStorageService } from '../../common/services/request-recording-storage.service';
import { decodeRequestRecording } from '../../common/utils/request-recording-codec';
import { displayedAttempt, requestTotals, toMessageDetail } from './message-detail-projection';

export interface MessageDetailResponse {
  message: {
    id: string;
    timestamp: string;
    agent_name: string | null;
    /** The tags the request carried: its key's tags when it arrived. */
    tags: Tags;
    model: string | null;
    /** The model the caller wrote in the body. */
    requested_model: string | null;
    status: string;
    autofix_status: AutofixStatus | null;
    error_message: string | null;
    error_code: string | null;
    error_http_status: number | null;
    error_origin: string | null;
    error_class: string | null;
    superseded: boolean;
    description: string | null;
    service_type: string | null;
    input_tokens: number;
    output_tokens: number;
    cache_read_tokens: number;
    cache_creation_tokens: number;
    cost_usd: number | null;
    duration_ms: number | null;
    trace_id: string | null;
    routing_tier: string | null;
    routing_reason: string | null;
    specificity_category: string | null;
    specificity_miscategorized: boolean;
    auth_type: string | null;
    provider_key_label: string | null;
    skill_name: string | null;
    fallback_from_model: string | null;
    fallback_index: number | null;
    session_key: string | null;
    feedback_rating: string | null;
    feedback_tags: string[] | null;
    feedback_details: string | null;
    request_headers: Record<string, string> | null;
    request_params: RequestParamDefaults | null;
    caller_attribution: CallerAttribution | null;
    header_tier_id: string | null;
    header_tier_name: string | null;
    header_tier_color: string | null;
    autofix_applied: boolean;
    autofix_role: string | null;
    autofix_operations: PhoenixOperation[] | null;
    /** Phoenix's decision behind this provider attempt. */
    autofix_decision: {
      status: string | null;
      issueId: string | null;
      patchId: string | null;
      healAttemptId: string | null;
      explanation?: PhoenixExplanation | null;
    } | null;
    /** The paired row (failed original ↔ successful retry), for the visual link. */
    autofix_sibling: { id: string; role: string | null; status: string } | null;
    attempts?: Array<{
      id: string;
      model: string | null;
      provider: string | null;
      status: string;
      auth_type: string | null;
      error_message: string | null;
      error_origin: string | null;
      error_class: string | null;
      error_http_status: number | null;
      duration_ms: number | null;
      cost_usd: number | null;
      input_tokens: number;
      output_tokens: number;
      fallback_from_model: string | null;
      fallback_index: number | null;
      request_headers: Record<string, string> | null;
      request_params: object | null;
      autofix_applied: boolean;
      autofix_role: string | null;
      autofix_operations: object | null;
      autofix_decision: object | null;
      recording: AttemptRecordingDetail | null;
    }>;
  };
}

export interface AttemptRecordingDetail {
  request_body: Record<string, unknown>;
  response_body: RecordingResponseBody | null;
  wire_format: string;
}

@Injectable()
export class MessageDetailsService {
  private readonly logger = new Logger(MessageDetailsService.name);

  constructor(
    @InjectRepository(AgentMessage)
    private readonly messageRepo: Repository<AgentMessage>,
    @Optional()
    @InjectRepository(ManifestRequest)
    private readonly requestRepo?: Repository<ManifestRequest>,
    @Optional()
    private readonly recordingStorage?: RequestRecordingStorageService,
  ) {}

  async getDetails(messageId: string, tenantId: string | null): Promise<MessageDetailResponse> {
    // No tenant → no messages, so any id is unknown.
    if (!tenantId) throw new NotFoundException('Message not found');

    const { request, attempts, message } = await this.findRequest(messageId, tenantId);
    if (!message && !request) throw new NotFoundException('Message not found');

    const recordingsByAttempt = await this.loadAttemptRecordings(attempts);

    const autofix_sibling = message?.autofix_group_id
      ? await this.findAutofixSibling(message.id, message.autofix_group_id, tenantId)
      : null;

    const totals = requestTotals(request, message, attempts);
    return {
      message: toMessageDetail(
        request,
        message,
        attempts,
        totals,
        autofix_sibling,
        recordingsByAttempt,
      ),
    };
  }

  /**
   * Resolve the id to its Manifest Request (with its attempts) or, failing
   * that, to a lone Provider Attempt.
   */
  private async findRequest(messageId: string, tenantId: string) {
    let request = this.requestRepo
      ? await this.requestRepo.findOne({ where: { id: messageId, tenant_id: tenantId } })
      : null;
    let attempts = request ? await this.loadAttempts(request.id, tenantId) : [];
    let message = request
      ? displayedAttempt(attempts)
      : await this.messageRepo
          .createQueryBuilder('m')
          .where('m.id = :id', { id: messageId })
          .andWhere('m.tenant_id = :tenantId', { tenantId })
          .getOne();

    // A Messages row fetched before the online backfill may still link to its
    // old synthetic attempt id. If the user opens it after that row has been
    // grouped, follow request_id and render the complete request instead of a
    // misleading one-attempt detail.
    if (!request && message?.request_id && this.requestRepo) {
      request = await this.requestRepo.findOne({
        where: { id: message.request_id, tenant_id: tenantId },
      });
      if (request) {
        attempts = await this.loadAttempts(request.id, tenantId);
        message = displayedAttempt(attempts) ?? message;
      }
    }
    return { request, attempts, message };
  }

  private loadAttempts(requestId: string, tenantId: string): Promise<AgentMessage[]> {
    return this.messageRepo.find({
      where: { request_id: requestId, tenant_id: tenantId },
      order: { timestamp: 'ASC' },
    });
  }

  private async loadAttemptRecordings(
    attempts: AgentMessage[],
  ): Promise<Map<string, AttemptRecordingDetail>> {
    const result = new Map<string, AttemptRecordingDetail>();
    if (!this.recordingStorage || attempts.length === 0) return result;

    await Promise.all(
      attempts.map(async (attempt) => {
        if (!attempt.recording_key) return;
        const payload = await this.loadRecording(attempt.id, attempt.recording_key);
        if (!payload) return;
        result.set(attempt.id, {
          request_body: payload.request_body,
          response_body: payload.response_body,
          wire_format: payload.wire_format,
        });
      }),
    );
    return result;
  }

  private async loadRecording(attemptId: string, storageKey: string) {
    if (!this.recordingStorage) return null;
    try {
      return await decodeRequestRecording(await this.recordingStorage.get(storageKey));
    } catch (error) {
      this.logger.warn(
        `Failed to load Provider Attempt recording ${attemptId}: ${
          error instanceof Error ? error.message : String(error)
        }`,
      );
      return null;
    }
  }

  /** Resolve the paired Autofix row (failed original ↔ successful retry). */
  private async findAutofixSibling(
    id: string,
    groupId: string,
    tenantId: string,
  ): Promise<{ id: string; role: string | null; status: string } | null> {
    const sibling = await this.messageRepo
      .createQueryBuilder('m')
      .where('m.autofix_group_id = :groupId', { groupId })
      .andWhere('m.tenant_id = :tenantId', { tenantId })
      .andWhere('m.id != :id', { id })
      .orderBy('m.timestamp', 'DESC')
      .getOne();
    if (!sibling) return null;
    return { id: sibling.id, role: sibling.autofix_role, status: sibling.status };
  }
}
