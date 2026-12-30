import { EventEmitter } from 'events';
import type { Response as ExpressResponse } from 'express';
import {
  createGuardNode,
  createRestoreNode,
  placeholderFor,
  type WorkflowNode,
} from 'manifest-shared';
import { failedWorkflow } from '../../workflow/workflow-engine';
import type { ProxyApiMode } from '../proxy-types';
import type { WorkflowExecution } from '../workflow-runtime.service';

export const API_MODES: ProxyApiMode[] = ['chat_completions', 'responses', 'messages'];
export const guard = createGuardNode('guard');
export const restore = createRestoreNode('restore');

/** An execution that reached its model, with one masked email. */
export function executionOf(...after: WorkflowNode[]): WorkflowExecution {
  const walk = failedWorkflow('');
  Object.assign(walk.result, { outcome: 'model', error: null });
  placeholderFor(walk.vault, 'EMAIL', 'jane@acme.com');
  return {
    walk: { ...walk, after },
    body: {},
    routingBody: {},
    resolved: null,
    tenantId: 't',
    agentId: 'a',
    finished: false,
  };
}

/** A response that keeps what really goes out. Like Express, `json` ends through `this.end`. */
export class FakeResponse extends EventEmitter {
  statusCode = 200;
  headersSent = false;
  destroyed = false;
  writableEnded = false;
  sent = '';
  bodies: unknown[] = [];
  ends = 0;
  headers = new Map<string, string>();

  getHeader(name: string) {
    return this.headers.get(name.toLowerCase());
  }
  setHeader(name: string, value: string) {
    this.headers.set(name.toLowerCase(), value);
  }
  removeHeader(name: string) {
    this.headers.delete(name.toLowerCase());
  }
  json(body: unknown) {
    this.bodies.push(body);
    this.end(JSON.stringify(body));
    return this;
  }
  write(chunk: unknown) {
    if (this.writableEnded) throw new Error('write after end');
    this.sent += String(chunk);
    return true;
  }
  end(chunk?: unknown) {
    if (chunk !== undefined) this.write(chunk);
    this.ends += 1;
    this.writableEnded = true;
    return this;
  }
  destroy() {
    this.destroyed = true;
    return this;
  }
  get asExpress(): ExpressResponse {
    return this as unknown as ExpressResponse;
  }
}

export function eventStream(): FakeResponse {
  const res = new FakeResponse();
  res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
  return res;
}

export const settle = (): Promise<void> => new Promise((resolve) => setImmediate(resolve));

const event = (data: Record<string, unknown>, named: boolean) =>
  `${named ? `event: ${String(data.type)}\n` : ''}data: ${JSON.stringify(data)}\n\n`;

/** One text delta per piece, in the format of the API. No `[DONE]`, no closing event. */
export function deltas(apiMode: ProxyApiMode, ...pieces: string[]): string {
  return pieces
    .map((text) => {
      if (apiMode === 'chat_completions') {
        const choices = [{ index: 0, delta: { content: text }, finish_reason: null }];
        return event({ id: 'c1', object: 'chat.completion.chunk', choices }, false);
      }
      if (apiMode === 'messages') {
        const delta = { type: 'text_delta', text };
        return event({ type: 'content_block_delta', index: 0, delta }, true);
      }
      const at = { item_id: 'i', output_index: 0, content_index: 0 };
      return event({ type: 'response.output_text.delta', ...at, delta: text }, true);
    })
    .join('');
}

/** A whole answer that was not streamed. */
export function jsonAnswer(apiMode: ProxyApiMode, text: string): Record<string, unknown> {
  if (apiMode === 'chat_completions') {
    return { id: 'x', choices: [{ index: 0, message: { role: 'assistant', content: text } }] };
  }
  if (apiMode === 'messages') return { id: 'x', content: [{ type: 'text', text }] };
  const content = [{ type: 'output_text', text }];
  return { id: 'x', output: [{ type: 'message', role: 'assistant', content }] };
}
