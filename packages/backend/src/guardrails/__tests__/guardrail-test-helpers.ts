import { GuardrailConnection } from '../../entities/guardrail-connection.entity';
import { DecisionService } from '../decisions/decision.service';
import { GuardrailCheckService } from '../guardrail-check.service';
import { GuardrailCheckError } from '../guardrail-check.types';
import { GuardrailConnectionStore } from '../guardrail-connection-store';

export const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });

/** A `fetch` that answers the same JSON at every call, each time as a fresh response. */
export const answering =
  (body: unknown, status = 200) =>
  async (): Promise<Response> =>
    json(body, status);

/** What an OpenAI-compatible endpoint answers when its model writes `content`. */
export const completion = (content: string) => ({ choices: [{ message: { content } }] });

/** What a test reads of a body sent to a service. */
export interface SentBody {
  messages: Array<{ role: string; content: string }>;
  [key: string]: unknown;
}

/** The parsed bodies of the calls a `fetch` mock received, in order. */
export function sentBodies(fetchMock: { mock: { calls: unknown[][] } }): SentBody[] {
  return fetchMock.mock.calls.map(
    ([, init]) => JSON.parse((init as RequestInit).body as string) as SentBody,
  );
}

export const NOT_FLAGGED = { flagged: false, categories: [], entities: [] };

export function connectionRow(overrides: Partial<GuardrailConnection> = {}): GuardrailConnection {
  return Object.assign(new GuardrailConnection(), {
    id: 'g1',
    tenant_id: 't1',
    provider: 'lakera_guard',
    name: 'Injection check',
    settings: {},
    api_key_encrypted: null,
    created_at: '2026-12-28T10:00:00.000Z',
    updated_at: '2026-12-28T10:00:00.000Z',
    ...overrides,
  });
}

/**
 * A store over a fake repository. `written(tenantId)` does what a write to the
 * tenant's connections does on every instance: it fires the listener the store
 * registered on the routing cache.
 */
export function storeOver(connections: unknown): {
  store: GuardrailConnectionStore;
  written: (tenantId: string) => void;
} {
  const listeners: Array<(tenantId: string) => void> = [];
  const routingCache = {
    addTenantInvalidationListener: (listener: (tenantId: string) => void) =>
      listeners.push(listener),
  };
  const store = new GuardrailConnectionStore(connections as never, routingCache as never);
  return { store, written: (tenantId) => listeners.forEach((listener) => listener(tenantId)) };
}

/** The check service and the decision service over one store and one fake repository. */
export function checkSetup(found: GuardrailConnection | null = connectionRow()) {
  const connections = {
    findOne: jest.fn().mockResolvedValue(found),
    find: jest.fn().mockResolvedValue(found ? [found] : []),
  };
  const { store, written } = storeOver(connections);
  const decisions = new DecisionService(connections as never, store);
  const service = new GuardrailCheckService(store, decisions);
  return { connections, store, written, decisions, service };
}

/** A `fetch` that never answers, and fails as `fetch` does when its signal fires. */
export function hangingFetch(_url: unknown, init: RequestInit): Promise<Response> {
  return new Promise((_resolve, reject) => {
    const signal = init.signal as AbortSignal;
    const abort = () => reject(new Error('aborted'));
    if (signal.aborted) abort();
    else signal.addEventListener('abort', abort);
  });
}

/** The reason a check failed with, or what else happened. */
export function reasonOf(run: Promise<unknown>): Promise<string> {
  return run.then(
    () => 'no error',
    (error: unknown) => (error instanceof GuardrailCheckError ? error.reason : `other: ${error}`),
  );
}

/** Moves the clock the store reads, without touching the timers of a call. */
export function movableClock(): { advance: (ms: number) => void } {
  let now = Date.now();
  jest.spyOn(Date, 'now').mockImplementation(() => now);
  return {
    advance: (ms) => {
      now += ms;
    },
  };
}
