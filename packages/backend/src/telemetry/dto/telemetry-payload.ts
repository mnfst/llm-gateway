/**
 * Shape of the payload POSTed once per 24h from a self-hosted install to the
 * ingest endpoint. All fields are derived aggregates — no per-request events,
 * no identifiers beyond the random `install_id` and the Manifest version.
 * Additive changes keep `schema_version: 1`; breaking changes bump it.
 *
 * Optional fields are flagged as such because installs running older Manifest
 * versions emit a strict subset. Receivers should feature-detect on presence,
 * not on `schema_version`.
 */
export interface TelemetryPayloadV1 {
  schema_version: 1;
  install_id: string;
  manifest_version: string;

  // Activity
  messages_total: number;
  messages_by_provider: Record<string, number>;
  messages_by_tier: Record<string, number>;
  messages_by_auth_type: Record<string, number>;

  // Volume
  tokens_input_total: number;
  tokens_output_total: number;

  /**
   * Total dollar value flowing through the install over the 24h window,
   * summed from the same `cost_usd` Manifest computes at routing time.
   * Rounded to cents to avoid leaking precision. Always present on installs
   * that ship this field — `0` when nothing chargeable was routed (e.g.
   * Ollama-only fleets). Optional in the DTO because older installs predate
   * the field; absence means "fall back to estimating from token counts".
   */
  cost_usd_total?: number;

  /**
   * Per-provider breakdown of `cost_usd_total`, keyed by the same canonical
   * provider buckets as `messages_by_provider` (registry ID for known
   * providers, `"custom"` for user-defined ones, `"unknown"` for legacy
   * NULLs). Values rounded to cents. Empty `{}` when no chargeable rows.
   */
  cost_usd_by_provider?: Record<string, number>;

  /**
   * Caller requests over the 24h window (request-first model: one row per
   * caller call; provider retries/fallbacks are attempts under it and are
   * NOT counted here). Optional because older installs predate the field.
   */
  requests_total?: number;

  /**
   * Requests that ended `failed` over the same window. Together with
   * `errors_by_class` this gives the receiver error visibility for installs
   * whose failures never reach the Phoenix heal path.
   */
  errors_total?: number;

  /**
   * Per-`error_class` split of `errors_total`, using the shared taxonomy
   * (`rate_limit`, `auth`, `invalid_request`, ...). Unknown values collapse
   * to `"other"` and unclassified NULLs to `"unknown"` — same
   * defense-in-depth as the tier map.
   */
  errors_by_class?: Record<string, number>;

  // Configuration
  agents_total: number;
  agents_by_platform: Record<string, number>;

  // Management surfaces (CLI + remote MCP). All derived from existing tables at
  // send time; nothing is counted per call. Optional because older installs
  // predate the fields.

  /** PATs minted by `mnfst login` (rows of `api_keys` named `cli`). */
  cli_keys_total?: number;
  /** Of those, keys that authenticated at least once in the last 7 days. */
  cli_keys_active_7d?: number;

  /** OAuth clients registered against the remote MCP server (not disabled). */
  mcp_clients_total?: number;
  /** Consent grants users gave to those clients. */
  mcp_consents_total?: number;
  /**
   * Access tokens minted in the 24h window. Tokens live 15 minutes, so an
   * actively used MCP session mints ~4/hour — this is the activity proxy
   * that stands in for a per-tool-call counter.
   */
  mcp_tokens_issued_24h?: number;
  /** Distinct clients that minted at least one access token in the window. */
  mcp_clients_active_24h?: number;
  /**
   * Registered clients keyed by their declared name, whitelisted to known MCP
   * hosts (`claude-code`, `cursor`, …). Anything else collapses to `"other"`
   * and a missing name to `"unknown"`, so a free-form client name never
   * leaves the install.
   */
  mcp_clients_by_name?: Record<string, number>;

  // Runtime
  platform: string;
  arch: string;
}

/**
 * Depth fields, sent together (all or none) so the receiver can tell a report
 * that carries them by `deployment`. Every value is an aggregate or a bucket
 * name from a fixed list; no identifier, name or value typed by a user.
 */
export interface TelemetryDepthFields {
  /** Hosting platform detected from its markers (`DEPLOYMENTS` in deployment.ts). */
  deployment: string;
  /** Accounts on the install (`user` rows). */
  users_total: number;
  /** Accounts whose agents routed at least one request in the window. */
  users_active_24h: number;
  /** Median duration of the window's successful requests in ms; null with none. */
  latency_ms_p50: number | null;
  /** 95th percentile of the same; null with none. */
  latency_ms_p95: number | null;
  /**
   * Requests by how they ended: `success`, `fallback` (a fallback hop saved
   * it), `healed` (Auto-fix saved it), `failed`, `pending`, `cancelled`.
   */
  requests_by_outcome: Record<string, number>;
  /** Failed requests by `error_origin` (shared taxonomy; NULL → `"unknown"`). */
  errors_by_origin: Record<string, number>;
  /**
   * Features set up, each a count from its config table: `fallback_routes`,
   * `header_tiers`, `specificity_routing`, `complexity_routing`, `autofix`,
   * `request_recording`, `spend_alerts`, `spend_limits`, `custom_providers`,
   * `provider_connections`, `subscription_connections`, `email_provider`.
   */
  features_in_use: Record<string, number>;
}

/**
 * Workflow fields, sent together (all or none) and marked by `workflows_saved`.
 * Counts, timings and keys from fixed lists only: a trait, a service of the
 * catalogue, a decision model the catalogue names (`maker:model`; any other
 * one is `other`), an outcome, a verdict, the status of a review. Never a
 * question, a policy, a label, a message, an endpoint, a header or tag name,
 * the name of an option or a connection's name.
 */
export interface TelemetryWorkflowFields {
  /** Keys with a saved workflow (live keys, the Playground left out). */
  workflows_saved: number;
  /** The same number: a saved workflow runs. Kept for the receiver. */
  workflows_enabled: number;
  /** Saved workflows that have each trait (`WORKFLOW_TRAITS`). */
  workflows_by_trait: Record<string, number>;
  /** Saved workflows with a step that calls each service. */
  workflows_by_service: Record<string, number>;
  /** Saved workflows that ask each decision model. */
  workflows_by_decision_model: Record<string, number>;
  /** Connected guardrails and decision models, by service. */
  guardrail_connections_by_service: Record<string, number>;
  /** Requests of the window from keys that have a saved workflow. */
  workflow_requests_24h: number;
  /** Runs of the window: all of them, runs are kept 30 days. */
  workflow_runs_24h: number;
  /** Those runs by how they ended: `model`, `blocked`, `review`, `error`. */
  workflow_runs_by_outcome: Record<string, number>;
  /** Runs in which a value was masked or removed. */
  workflow_runs_masked_24h: number;
  /** Runs in which a guard step met an image or a file its guardrail cannot read. */
  workflow_runs_with_files_24h: number;
  /** Of those, the runs a guard step stopped for that reason. */
  workflow_runs_files_blocked_24h: number;
  /** Steps that called each service in those runs. */
  workflow_step_calls: Record<string, number>;
  /** The ones that failed, as `<service>:<class>` (`timeout`, `http_4xx`, `http_5xx`, `error`). */
  workflow_step_failures: Record<string, number>;
  /** Median and 95th percentile of a step's duration in ms, by service. */
  workflow_step_ms_p50: Record<string, number>;
  workflow_step_ms_p95: Record<string, number>;
  /** Decision steps of those runs by the model asked, named as `workflows_by_decision_model`. */
  workflow_decision_calls_by_model: Record<string, number>;
  /**
   * What the steps of those runs were answered, as `<service>:<verdict>`:
   * `flagged` or `clean` from a guardrail, `yes`, `no`, `unsure` or `option`
   * (one of a choice's options, never its name) from a decision model. A step
   * that failed or was skipped is in none.
   */
  workflow_step_verdicts: Record<string, number>;
  /** The verdicts of the decision steps as `<model>:<verdict>`, the model named as above. */
  workflow_decision_verdicts_by_model: Record<string, number>;
  /** Answers held for a person in the window, by what became of them (`WORKFLOW_REVIEW_STATUSES`). */
  workflow_reviews_24h: Record<string, number>;
  /** Answers waiting for a person now, whenever they were held. */
  workflow_reviews_pending: number;
  /** Time the steps of a run took together in ms (the model call left out); null without runs. */
  workflow_ms_p50: number | null;
  workflow_ms_p95: number | null;
}

/** What one daily report carries: the v1 payload plus, when built, the depth and workflow fields. */
export type TelemetryReport = TelemetryPayloadV1 &
  Partial<TelemetryDepthFields> &
  Partial<TelemetryWorkflowFields>;
