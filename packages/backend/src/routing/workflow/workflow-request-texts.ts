import type { ProxyApiMode } from '../proxy/proxy-types';
import { countRequestFiles } from './workflow-body-files';
import { readRequestTexts, visitRequestTexts, type RequestText } from './workflow-body-text';
import { cloneJson, type Json } from './workflow-json-text';

/**
 * The texts of one request, as the steps of a workflow see and change them.
 * A change is applied to the body sent to the provider and to the one routing
 * reads (often the same object), each copied before its first change, so the
 * body the caller sent is never touched.
 */
export class WorkflowRequestTexts {
  private forward: Json;
  private routing: Json;
  private copied = false;
  private texts: RequestText[] | null = null;

  constructor(
    body: Json,
    routingBody: Json | undefined,
    private readonly apiMode: ProxyApiMode,
  ) {
    this.forward = body;
    this.routing = routingBody ?? body;
  }

  /** The texts of the request as they are now. Read once, and again after a change. */
  read(): RequestText[] {
    this.texts ??= readRequestTexts(this.forward, this.apiMode);
    return this.texts;
  }

  rewrite(map: (text: string) => string): void {
    if (!this.copied) {
      const shared = this.routing === this.forward;
      this.forward = cloneJson(this.forward);
      this.routing = shared ? this.forward : cloneJson(this.routing);
      this.copied = true;
    }
    this.texts = null;
    visitRequestTexts(this.forward, this.apiMode, (text) => map(text));
    if (this.routing !== this.forward) {
      visitRequestTexts(this.routing, this.apiMode, (text) => map(text));
    }
  }

  /**
   * The images, sounds and files of the request, which no guardrail reads.
   * `latest`: only from the last message the user wrote on.
   */
  files(latest: boolean): number {
    let from = 0;
    if (latest) for (const entry of this.read()) if (entry.role === 'user') from = entry.message;
    return countRequestFiles(this.forward, this.apiMode, from);
  }

  /** True once a step changed the request. */
  changed(): boolean {
    return this.copied;
  }

  /** The body to send to the provider, after the changes. */
  body(): Json {
    return this.forward;
  }

  /** The body routing reads, after the changes. */
  routingBody(): Json {
    return this.routing;
  }
}
