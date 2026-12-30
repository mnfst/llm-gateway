import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { In, Repository } from 'typeorm';
import {
  DECISION_PROVIDER_IDS,
  isDecisionProvider,
  type DecisionInput,
  type DecisionProviderId,
  type DecisionQuestion,
  type DecisionRequest,
  type DecisionResponse,
} from 'manifest-shared';
import { GuardrailConnection } from '../../entities/guardrail-connection.entity';
import { GuardrailCheckError } from '../guardrail-check.types';
import {
  callWithSecondTry,
  globalFetch,
  isKnownConnection,
  type KnownConnection,
} from '../guardrail-connection-access';
import { GuardrailConnectionStore } from '../guardrail-connection-store';
import { DECISION_CLIENTS } from './clients';
import { resolveDecisionRoute } from './decision-model-routes';

export const DECISION_TIMEOUT_MS = 10_000;

/** What a caller asks a decision model. */
export interface DecisionAsk {
  model?: string | null;
  input: DecisionInput;
  questions: DecisionQuestion[];
}

export interface DecisionOptions {
  signal?: AbortSignal;
  timeoutMs?: number;
  /** A test from the dashboard: the circuit breaker is neither read nor fed. */
  probe?: boolean;
}

type DecisionConnection = KnownConnection & { provider: DecisionProviderId };

function isDecisionConnection(row: GuardrailConnection): row is DecisionConnection {
  return isKnownConnection(row) && isDecisionProvider(row.provider);
}

/** Asks the decision models a tenant connected. The workflow engine and `/v1/decisions` use it. */
@Injectable()
export class DecisionService {
  /** How long one decision may take, unless the caller sets its own limit. */
  timeoutMs = DECISION_TIMEOUT_MS;

  constructor(
    @InjectRepository(GuardrailConnection)
    private readonly connections: Repository<GuardrailConnection>,
    private readonly store: GuardrailConnectionStore,
  ) {}

  /**
   * Asks one of the tenant's decision model connections. `ask.model` overrides
   * the connection's own model. Throws a `GuardrailCheckError`: `not_found`
   * when the connection is not the tenant's or is not a decision model.
   */
  async decide(
    tenantId: string,
    connectionId: string,
    ask: DecisionAsk,
    options: DecisionOptions = {},
  ): Promise<DecisionResponse> {
    const row = await this.store.load(tenantId, connectionId);
    if (!isDecisionConnection(row)) throw new GuardrailCheckError('not_found');
    return this.ask(row, ask.model, ask, options);
  }

  /**
   * For the gateway endpoint: asks the tenant's connection that serves
   * `request.model`, and answers under that id. Throws a `GuardrailCheckError`:
   * `model_not_found` when no connection serves it.
   */
  async decideByModel(
    tenantId: string,
    request: DecisionRequest,
    signal?: AbortSignal,
  ): Promise<DecisionResponse> {
    const rows = await this.connections.find({
      where: { tenant_id: tenantId, provider: In([...DECISION_PROVIDER_IDS]) },
      order: { created_at: 'ASC', id: 'ASC' },
    });
    const route = resolveDecisionRoute(request.model, rows.filter(isDecisionConnection));
    if (!route) throw new GuardrailCheckError('model_not_found');
    const response = await this.ask(route.connection, route.model, request, { signal });
    return { ...response, model: request.model };
  }

  private async ask(
    row: DecisionConnection,
    model: string | null | undefined,
    ask: Pick<DecisionAsk, 'input' | 'questions'>,
    options: DecisionOptions,
  ): Promise<DecisionResponse> {
    if (!options.probe) this.store.assertAvailable(row.id);
    const { settings, apiKey } = await this.store.accessOf(row);
    const modelId = (model ?? '').trim() || (settings.model ?? '').trim();
    if (modelId === '') throw new GuardrailCheckError('invalid_settings');
    const client = DECISION_CLIENTS[row.provider];
    const request = { model: modelId, input: ask.input, questions: ask.questions };
    try {
      const response = await callWithSecondTry(
        options.timeoutMs ?? this.timeoutMs,
        options.signal,
        (signal) => client({ settings, apiKey, request, signal, fetchFn: globalFetch }),
      );
      if (!options.probe) this.store.succeeded(row.id);
      return response;
    } catch (error) {
      // A caller that went away is not a failure of the service.
      if (!options.probe && !options.signal?.aborted) this.store.failed(row.id, error);
      throw error;
    }
  }
}
