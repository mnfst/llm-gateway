import { ConflictException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository, type SelectQueryBuilder } from 'typeorm';
import {
  WORKFLOW_REVIEW_MAX_CHARS,
  WORKFLOW_REVIEW_MAX_PENDING,
  type WorkflowReviewAnswer,
  type WorkflowReviewDecision,
  type WorkflowReviewDetail,
  type WorkflowReviewList,
  type WorkflowReviewStatus,
  type WorkflowReviewSummary,
} from 'manifest-shared';
import {
  decryptWithAny,
  encrypt,
  getDecryptionSecrets,
  getEncryptionSecret,
} from '../../common/utils/crypto.util';
import { utcNow } from '../../common/utils/postgres-sql';
import { Agent } from '../../entities/agent.entity';
import { WorkflowReview } from '../../entities/workflow-review.entity';
import type { ProxyApiMode } from '../proxy/proxy-types';
import { readAnswerText, readStreamAnswerText } from './workflow-answer';

export const WORKFLOW_REVIEWS_LIST_MAX = 100;
export const WORKFLOW_REVIEWS_LIST_DEFAULT = 50;
/** Longest stored answer, envelope included: what a held stream can weigh at most. */
export const WORKFLOW_REVIEW_MAX_STORED_CHARS = 4_000_000;

/** A held answer as the caller would have got it: one JSON body, or the events of a stream. */
export type HeldAnswer = { format: 'json'; body: unknown } | { format: 'stream'; events: string };

export interface KeepReviewInput {
  id: string;
  tenantId: string;
  agentId: string;
  requestId?: string | null;
  nodeId: string;
  apiMode: ProxyApiMode;
  answer: HeldAnswer;
}

export interface ReviewListFilter {
  status?: WorkflowReviewStatus;
  agentId?: string;
  limit?: number;
}

/** Stored as UTC wall-clock, so read back as text and labelled UTC. */
const iso = (column: string): string => `to_char(${column}, 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')`;

function textOf(answer: HeldAnswer, apiMode: ProxyApiMode): string {
  return answer.format === 'json'
    ? readAnswerText(answer.body, apiMode)
    : readStreamAnswerText(answer.events, apiMode);
}

/**
 * The answers a workflow step held back for a person. The caller got the
 * step's message; the answer waits here, encrypted, until someone of the
 * account releases it (the caller then reads it at `GET /v1/reviews/:id`) or
 * keeps it back (it is deleted at once).
 */
@Injectable()
export class WorkflowReviewService {
  private readonly logger = new Logger(WorkflowReviewService.name);

  constructor(
    @InjectRepository(WorkflowReview)
    private readonly repo: Repository<WorkflowReview>,
  ) {}

  /**
   * Keeps a held answer. False when it is not kept: too long, too many
   * already waiting for this account, or the write failed. The answer is then
   * only stopped, as it was going to be. Never throws.
   */
  async keep(input: KeepReviewInput): Promise<boolean> {
    try {
      const text = textOf(input.answer, input.apiMode);
      const stored = JSON.stringify(input.answer);
      if (
        text.length > WORKFLOW_REVIEW_MAX_CHARS ||
        stored.length > WORKFLOW_REVIEW_MAX_STORED_CHARS
      ) {
        this.logger.warn(`Held answer of agent=${input.agentId} is too long to keep for a review`);
        return false;
      }
      if (await this.queueIsFull(input.tenantId)) {
        this.logger.warn(
          `tenant=${input.tenantId} has ${WORKFLOW_REVIEW_MAX_PENDING} answers waiting for a review: not keeping another`,
        );
        return false;
      }
      await this.repo.insert({
        id: input.id,
        tenant_id: input.tenantId,
        agent_id: input.agentId,
        request_id: input.requestId ?? null,
        node_id: input.nodeId,
        status: 'pending',
        api_mode: input.apiMode,
        answer_encrypted: encrypt(stored, getEncryptionSecret()),
        chars: text.length,
        created_at: utcNow,
      });
      return true;
    } catch (error) {
      this.logger.warn(`Failed to keep a held answer for agent=${input.agentId}: ${error}`);
      return false;
    }
  }

  async list(tenantId: string, filter: ReviewListFilter = {}): Promise<WorkflowReviewList> {
    const requested = Number.isFinite(filter.limit) ? Math.floor(filter.limit as number) : 0;
    const take = Math.min(
      WORKFLOW_REVIEWS_LIST_MAX,
      requested > 0 ? requested : WORKFLOW_REVIEWS_LIST_DEFAULT,
    );
    const query = this.select().where('review.tenant_id = :tenantId', { tenantId });
    if (filter.status) query.andWhere('review.status = :status', { status: filter.status });
    if (filter.agentId) query.andWhere('review.agent_id = :agentId', { agentId: filter.agentId });
    const reviews = await query
      .orderBy('review.created_at', 'DESC')
      .limit(take)
      .getRawMany<WorkflowReviewSummary>();
    const waiting = this.repo
      .createQueryBuilder('review')
      .where('review.tenant_id = :tenantId', { tenantId })
      .andWhere(`review.status = 'pending'`);
    if (filter.agentId) waiting.andWhere('review.agent_id = :agentId', { agentId: filter.agentId });
    return { reviews, pending: await waiting.getCount() };
  }

  /** One review with the text of its answer, for someone of the account. */
  async get(tenantId: string, id: string): Promise<WorkflowReviewDetail> {
    const summary = await this.select()
      .addSelect('review.answer_encrypted', 'answer_encrypted')
      .addSelect('review.api_mode', 'api_mode')
      .where('review.tenant_id = :tenantId', { tenantId })
      .andWhere('review.id = :id', { id })
      .getRawOne<WorkflowReviewSummary & { answer_encrypted: string | null; api_mode: string }>();
    if (!summary) throw new NotFoundException('Review not found');
    const { answer_encrypted: encrypted, api_mode: apiMode, ...rest } = summary;
    const answer = this.read(id, encrypted);
    return { ...rest, text: answer ? textOf(answer, apiMode as ProxyApiMode) : null };
  }

  /**
   * Releases a waiting answer or keeps it back. One statement decides, so two
   * people who answer at once cannot both win. An answer kept back is deleted.
   */
  async decide(
    tenantId: string,
    id: string,
    decision: WorkflowReviewDecision,
    userId: string | null,
  ): Promise<WorkflowReviewDetail> {
    const approved = decision === 'approve';
    const update = this.repo
      .createQueryBuilder()
      .update(WorkflowReview)
      .set({
        status: approved ? 'approved' : 'rejected',
        decided_at: utcNow,
        decided_by_user_id: userId,
        ...(approved ? {} : { answer_encrypted: null }),
      })
      .where('id = :id', { id })
      .andWhere('tenant_id = :tenantId', { tenantId })
      .andWhere(`status = 'pending'`);
    const { affected } = await update.execute();
    const review = await this.get(tenantId, id);
    if (!affected)
      throw new ConflictException(`This answer is no longer waiting: ${review.status}`);
    return review;
  }

  /**
   * What the caller reads: the state of the review of one of its own answers,
   * and the answer once it is released. Null when this key holds no such review.
   */
  async forCaller(agentId: string, id: string): Promise<WorkflowReviewAnswer | null> {
    const row = await this.repo
      .createQueryBuilder('review')
      .select('review.status', 'status')
      .addSelect('review.api_mode', 'api_mode')
      .addSelect('review.answer_encrypted', 'answer_encrypted')
      .addSelect(iso('review.created_at'), 'created_at')
      .addSelect(iso('review.decided_at'), 'decided_at')
      .where('review.id = :id', { id })
      .andWhere('review.agent_id = :agentId', { agentId })
      .getRawOne<{
        status: WorkflowReviewStatus;
        api_mode: ProxyApiMode;
        answer_encrypted: string | null;
        created_at: string;
        decided_at: string | null;
      }>();
    if (!row) return null;
    const base: WorkflowReviewAnswer = {
      id,
      object: 'workflow.review',
      status: row.status,
      created_at: row.created_at,
      decided_at: row.decided_at,
    };
    const answer = row.status === 'approved' ? this.read(id, row.answer_encrypted) : null;
    if (!answer) return base;
    const text = textOf(answer, row.api_mode);
    return answer.format === 'json'
      ? { ...base, text, response: answer.body }
      : { ...base, text, events: answer.events };
  }

  /** True when the account already has as many answers waiting as it may. */
  private async queueIsFull(tenantId: string): Promise<boolean> {
    const last = await this.repo
      .createQueryBuilder('review')
      .select('review.id', 'id')
      .where('review.tenant_id = :tenantId', { tenantId })
      .andWhere(`review.status = 'pending'`)
      .offset(WORKFLOW_REVIEW_MAX_PENDING - 1)
      .limit(1)
      .getRawOne<{ id: string }>();
    return Boolean(last);
  }

  /** The stored answer; null when it was deleted or can no longer be read. */
  private read(id: string, encrypted: string | null): HeldAnswer | null {
    if (!encrypted) return null;
    try {
      const { plaintext } = decryptWithAny(encrypted, getDecryptionSecrets());
      return JSON.parse(plaintext) as HeldAnswer;
    } catch {
      this.logger.warn(`The answer of review=${id} can no longer be read`);
      return null;
    }
  }

  private select(): SelectQueryBuilder<WorkflowReview> {
    return this.repo
      .createQueryBuilder('review')
      .innerJoin(Agent, 'agent', 'agent.id = review.agent_id')
      .select('review.id', 'id')
      .addSelect('agent.name', 'agent_name')
      .addSelect('review.request_id', 'request_id')
      .addSelect('review.node_id', 'node_id')
      .addSelect('review.status', 'status')
      .addSelect('review.chars', 'chars')
      .addSelect(iso('review.created_at'), 'created_at')
      .addSelect(iso('review.decided_at'), 'decided_at');
  }
}
