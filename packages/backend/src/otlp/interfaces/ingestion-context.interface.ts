import type { AllowedLabels, Labels } from 'manifest-shared';

export interface IngestionContext {
  tenantId: string;
  agentId: string;
  agentName: string;
  /**
   * The tenant's owning user, when one exists. Informational attribution
   * only (e.g. requests.user_id) — never used for scoping or auth.
   */
  userId: string | null;
  /** The key's own labels, read from the agent row on every request (C15). */
  keyLabels?: Labels;
  /** The key's restriction map (C5), enforced by the proxy from S6. */
  allowedLabels?: AllowedLabels;
  /**
   * The effective labels of this one request: keyLabels overridden name by
   * name by the x-manifest-labels header. Set by the proxy controller; the
   * recorder writes it on the request and its attempts.
   */
  labels?: Labels;
}

/**
 * Attribution for a request the auth guard REJECTED but could still trace back
 * to an agent (today: an expired key, M004). Deliberately a separate property
 * from `ingestionContext` — the request is unauthenticated, and nothing
 * downstream may mistake this for a passing auth check. Only the proxy's
 * exception filter reads it, to record the rejection as a message row.
 */
export interface RequestWithManifestErrorContext {
  manifestErrorContext?: IngestionContext;
}
