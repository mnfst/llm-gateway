/**
 * In-memory TTL map for pending OAuth flows (state → flow data). Each
 * provider service holds its own instance — sharing one across providers
 * would tangle their cleanup cadences for no benefit.
 *
 * Not safe behind a load balancer. The OAuth flows that use this store
 * complete in-process within a few minutes, which is acceptable for
 * single-replica deployments and dev. Multi-replica deployments would
 * need a Redis-backed store; out of scope here.
 */
export interface PendingEntry {
  expiresAt: number;
}

export class PendingStore<T extends PendingEntry> {
  private readonly entries_ = new Map<string, T>();

  constructor(private readonly ttlMs: number) {}

  set(key: string, value: Omit<T, 'expiresAt'> & Partial<PendingEntry>): T {
    this.cleanup();
    const entry = { ...value, expiresAt: Date.now() + this.ttlMs } as T;
    this.entries_.set(key, entry);
    return entry;
  }

  /** Returns the entry even if expired — caller decides how to differentiate. */
  peek(key: string): T | undefined {
    return this.entries_.get(key);
  }

  delete(key: string): void {
    this.entries_.delete(key);
  }

  size(): number {
    this.cleanup();
    return this.entries_.size;
  }

  isEmpty(): boolean {
    return this.size() === 0;
  }

  private cleanup(): void {
    const now = Date.now();
    for (const [key, value] of this.entries_) {
      if (value.expiresAt < now) this.entries_.delete(key);
    }
  }
}
