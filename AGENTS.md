# Manifest Development Guidelines

This is the agent guide for every coding agent. Claude Code loads it through `.claude/CLAUDE.md`, which imports this file; edit this file, not the stub.

Last updated: 2026-12-28

## What Manifest Is

**Manifest** is an open-source LLM gateway for **AI agents** and apps. It connects API keys, subscriptions and local models to one OpenAI-compatible endpoint, with routing, fallbacks and Autofix, and works with 700+ models. Routing means **default routing** (one model + up to 5 fallbacks) and **custom header routing**; complexity and specificity (task-type) routing are being retired (see [Routing deprecation](#routing-deprecation-legacy-vs-clean-cohorts)). The dashboard tracks logical requests and their provider attempts, costs, and tokens across any agent that speaks OpenAI-compatible HTTP. The repo is [`mnfst/manifest`](https://github.com/mnfst/manifest) (formerly `mnfst/llm-gateway`, which still redirects).

**"Key" is the dashboard word for an agent.** The UI labels agents **Keys** (nav item "Keys", routes under `/keys`, categories `AI agent` / `Automation` / `App AI SDK` / `Coding Assistant` from `CATEGORY_LABELS` in `packages/shared/src/agent-type.ts`). This is a **copy-level rename only**: backend code, database tables (`agents`, `agent_messages`, …), API routes (`/api/v1/agents/*`), and entity/service names all still say _agent_. Legacy `/agents/*` and `/harnesses/*` dashboard URLs redirect to `/keys/*` in one hop. "Harness" is the former dashboard name. When writing UI copy say "key"; when writing code or API docs keep "agent".

**Product note:** this repo is **Manifest**, the open-source LLM gateway, available and maintained. The product name is just "Manifest": never "Manifest Gateway", "Manifest LLM Gateway" or "LLM Gateway" as a name in titles, headings, alt text or logos; lowercase "LLM gateway" as a description in a sentence is fine. The dashboard and the READMEs carry no promotion of any other Manifest product: not the self-healing layer at `dashboard.manifest.build` (on hold), and no API Bot banner or sidebar card (removed). The sidebar carries no "Custom development" button either (removed with its contact dialog). The backend route `POST /api/v1/services/contact`, which relays to `https://manifest.build/api/contact`, is still there but no dashboard surface calls it.

**Supported agents**: see `AGENT_PLATFORMS` in `packages/shared/src/agent-type.ts` for the current list (OpenClaw, Hermes, Claude Code, OpenCode, generic OpenAI/Anthropic SDK slots, and others — don't duplicate the list here, it grows independently of this doc). OpenClaw remains the deepest integration, but no new code or copy should frame Manifest as OpenClaw-only. When adding examples, prefer "AI agent" as the noun and pick OpenClaw as the worked example rather than the sole target. Manifest is consumed as a generic OpenAI-compatible HTTP endpoint — there are no first-party OpenClaw plugins in this repo anymore.

Wingman — the gateway tester for sending requests against a Manifest backend while impersonating any of the supported agents (useful for routing/header-classifier reproductions) — lives in its own repo at [`mnfst/wingman`](https://github.com/mnfst/wingman) and is hosted at [`wingman.manifest.build`](https://wingman.manifest.build). The dashboard embeds it as an iframe drawer **in dev mode only** — it is dead-code-eliminated from production / self-hosted bundles via `__DEV_MODE__`. The backend allows the hosted Wingman origin through CORS in both dev and production (production also honors `WINGMAN_CORS_ORIGINS`), while the CSP `frame-src` that permits the drawer iframe stays dev-only; both are wired in `packages/backend/src/cors-csp-config.ts`.

**Whenever working in dev mode (`/serve`, `npm run dev`, etc.), the Wingman drawer is expected to be available** — open the FAB at the bottom-right of the dashboard (or hit ⌘/Ctrl+Shift+W) and confirm the iframe loads `https://wingman.manifest.build` cleanly. The drawer is part of the dev surface area, so a broken iframe means the dev environment is broken. `/serve` is **dev-only** — never use it to validate production behavior.

**Three management surfaces share one REST API.** The dashboard, the `mnfst` CLI (`packages/cli/`), and the remote MCP server (`packages/backend/src/mcp/`) all drive the same `/api/v1/*` services with the same tenant scoping. Add a capability to the service layer once, then expose it on whichever surfaces need it; never fork logic per surface. See [CLI login](#cli-login-mnfst-login) and [Remote MCP server](#remote-mcp-server) below.

## IMPORTANT: Self-Hosted First

Self-hosted is the primary target. When starting the app for development or testing (e.g. `/serve`), **set `MANIFEST_MODE=selfhosted`** in `packages/backend/.env` (the code still defaults to `cloud` outside a container, so set it explicitly). Use `MANIFEST_MODE=cloud` only when working on cloud-only behavior. Every dev session must use a **fresh PostgreSQL database** via Docker — multiple concurrent dev instances sharing one DB cause cross-run data pollution and intermittent test failures:

```bash
# 1. Ensure the postgres_db container is running
docker start postgres_db 2>/dev/null || \
  docker run -d --name postgres_db -e POSTGRES_USER=myuser -e POSTGRES_PASSWORD=mypassword -e POSTGRES_DB=mydatabase -p 5432:5432 postgres:16

# 2. Create a pristine database with a unique name
DB_NAME="manifest_$(openssl rand -hex 4)"
docker exec postgres_db psql -U myuser -d postgres -c "CREATE DATABASE $DB_NAME;"

# 3. Update DATABASE_URL in packages/backend/.env to use the new database
# DATABASE_URL=postgresql://myuser:mypassword@localhost:5432/$DB_NAME

# 4. Ensure MANIFEST_MODE=selfhosted and SEED_DATA=true in .env so the database is populated on startup
```

This guarantees each session starts with a clean, isolated database and avoids all cross-instance conflicts.

## Testing OpenClaw Integration

To test routing from an OpenClaw agent against a local Manifest dev server, point OpenClaw at the dev server's OpenAI-compatible proxy directly — there is no plugin anymore:

```bash
# 1. Build and start the backend in self-hosted mode
npm run build
MANIFEST_MODE=selfhosted PORT=38238 BIND_ADDRESS=127.0.0.1 \
  node -r dotenv/config packages/backend/dist/main.js

# 2. Configure OpenClaw to use the dev server as a generic OpenAI-compatible provider
openclaw config set models.providers.manifest '{"baseUrl":"http://localhost:38238/v1","api":"openai-completions","apiKey":"local-dev-key","models":[{"id":"auto","name":"Manifest Auto"}]}'
openclaw config set agents.defaults.model.primary manifest/auto

# 3. Restart the gateway
openclaw gateway restart
```

The `AgentKeyAuthGuard` accepts any non-`mnfst_*` token from loopback IPs in the self-hosted version, so loopback-only testing works even without a valid key. After restarting the backend, also restart the OpenClaw gateway — it doesn't reconnect automatically.

## Active Technologies

- **Backend**: NestJS 11, TypeORM 0.3, PostgreSQL 16, Better Auth, class-validator, class-transformer, Helmet
- **Frontend**: SolidJS, Vite, uPlot (charts), Better Auth client, custom CSS theme
- **Runtime**: TypeScript 5.x (strict mode). CI pins Node.js 24 (`.github/workflows/release.yml`); no `engines` field enforces this locally.
- **Monorepo**: npm workspaces + Turborepo
- **Release**: Changesets for version management + GitHub Actions for Docker image release

## Project Structure

```text
packages/
├── backend/
│   ├── src/
│   │   ├── instrument.ts                    # Sentry init, imported first (before any other import)
│   │   ├── main.ts                          # Bootstrap: Helmet, ValidationPipe, Better Auth mount, CORS
│   │   ├── app.module.ts                    # Root module (guards: ApiKey, Session, Throttler)
│   │   ├── config/app.config.ts             # Environment variable config
│   │   ├── auth/
│   │   │   ├── auth.instance.ts             # Better Auth singleton (email/pass + 3 OAuth + jwt/mcp plugins)
│   │   │   ├── auth.module.ts               # Registers SessionGuard as APP_GUARD
│   │   │   ├── session.guard.ts             # Cookie session auth via Better Auth
│   │   │   ├── current-user.decorator.ts    # @CurrentUser() param decorator
│   │   │   ├── cli-auth.controller.ts, cli-auth.service.ts # Browser login for the mnfst CLI (PKCE code → `cli` PAT)
│   │   │   ├── me.controller.ts             # GET /api/v1/me identity probe (tenant, user, auth method, expiry)
│   │   │   └── mcp-scopes.ts                # mcp:read / mcp:write scope constants (leaf module, no Better Auth import)
│   │   ├── database/
│   │   │   ├── database.module.ts           # TypeORM PostgreSQL config
│   │   │   ├── database-seeder.service.ts   # Seeds demo data (users, agents, security events)
│   │   │   ├── datasource.ts               # CLI DataSource for migration commands
│   │   │   ├── pricing-sync.service.ts      # OpenRouter pricing data sync
│   │   │   ├── ollama-sync.service.ts       # Ollama model sync
│   │   │   ├── quality-score.util.ts        # Model quality scoring
│   │   │   └── seed-messages.ts             # Demo request/provider-attempt seed data
│   │   ├── entities/                        # TypeORM entities (30 entities)
│   │   │   ├── tenant.entity.ts             # Multi-tenant root
│   │   │   ├── agent.entity.ts              # Agent (belongs to tenant)
│   │   │   ├── agent-api-key.entity.ts      # OTLP ingest keys (mnfst_*)
│   │   │   ├── cli-auth-code.entity.ts      # Short-lived PKCE codes for `mnfst login`
│   │   │   ├── tenant-tag.entity.ts         # Tag pairs a tenant uses (tag list, suggestions, tag pages)
│   │   │   └── ...                          # request, agent-message (provider attempt), tenant-provider, tier-assignment, header-tier, etc.
│   │   ├── common/
│   │   │   ├── guards/api-key.guard.ts      # X-API-Key header auth (timing-safe)
│   │   │   ├── decorators/public.decorator.ts
│   │   │   ├── dto/                         # create-agent, range-query, rename-agent DTOs
│   │   │   ├── filters/spa-fallback.filter.ts
│   │   │   ├── interceptors/               # agent-cache, user-cache
│   │   │   ├── constants/                   # api-key, cache, ollama, providers, openai-models, xai-models, subscription-clients
│   │   │   ├── services/                    # ingest-event-bus, manifest-runtime, tenant-cache, request-recording-storage
│   │   │   └── utils/                       # crypto, hash, range, period, slugify, url-validation, provider-inference, postgres-sql, cost-calculator, detect-self-hosted, frontend-path, og-rewrite, secret-scrub, ttl-cache, local-ip, etc.
│   │   ├── health/                          # @Public() health check
│   │   ├── analytics/                       # Dashboard analytics
│   │   │   ├── controllers/                 # overview, tokens, costs, messages, agents
│   │   │   └── services/                    # aggregation + timeseries-queries + query-helpers
│   │   ├── otlp/                            # Agent key auth + onboarding
│   │   │   ├── guards/agent-key-auth.guard.ts # Bearer token auth (agent API keys)
│   │   │   └── services/api-key.service.ts  # Agent onboarding (creates tenant+agent+key)
│   │   ├── routing/                         # LLM routing (providers, tiers, proxy, scorer)
│   │   │   ├── proxy/                       # OpenAI-compatible proxy (anthropic/google adapters, fallback chain, attempt recording, caller-classifier)
│   │   │   ├── autofix/                     # Autofix self-healing (Phoenix client + heal-once flow)
│   │   │   ├── routing-core/               # Tier, provider, specificity services + cache
│   │   │   ├── resolve/                     # Scoring-based tier + specificity resolution
│   │   │   ├── custom-provider/             # Custom provider CRUD (+ `alias`, the public model-id prefix in /v1/models)
│   │   │   ├── header-tiers/               # Header-based tier overrides
│   │   │   ├── route-test/                  # One real request through a key (MCP `manifest_routing_test` + dashboard test-request)
│   │   │   ├── oauth/                       # OAuth flows (Gemini, OpenAI, Kiro, MiniMax)
│   │   │   └── specificity.controller.ts   # Specificity routing CRUD endpoints
│   │   ├── scoring/                         # Request complexity scoring engine
│   │   │   ├── keywords.ts                 # Keyword lists for all dimensions (complexity + specificity)
│   │   │   ├── specificity-detector.ts     # Task-type detection (coding, trading, etc.)
│   │   │   └── scan-messages.ts            # Message scanner for specificity detection
│   │   ├── store/                           # The store: every model Manifest can serve, its offers, and usage per model
│   │   ├── model-prices/                    # Model pricing management + sync
│   │   ├── notifications/                   # Alert rules, email providers, cron
│   │   ├── tags/                            # Tags on keys: GET /tags, tag pages, bulk set/unset, tenant_tags upserts
│   │   ├── list-views/                      # Columns of the Keys list and the Requests log: arrangement + actions (list_views table)
│   │   ├── page-layouts/                    # Layout of the Overview page: blocks, order, widths (page_layouts table)
│   │   ├── playground/                      # Prompt playground (runs, columns, starred/best)
│   │   ├── github/                          # GitHub stars endpoint
│   │   ├── sse/                             # Server-Sent Events for real-time updates
│   │   ├── setup/                           # First-run admin setup wizard
│   │   ├── free-models/                     # Free LLM model catalog
│   │   ├── model-discovery/                 # Per-provider model fetching + fallback
│   │   ├── billing/                         # Stripe billing status + plan limits
│   │   ├── discovery/                       # Self-hosted discovery onboarding (forwarded to Peacock)
│   │   ├── crm-metrics/                     # Cloud-only internal feed: Autofix-healed cohort + waitlist claims + corporate signups (secret-gated)
│   │   ├── cors-csp-config.ts               # Wingman CORS/CSP origin allowlists
│   │   ├── sentry/                          # Sentry init-options builder (SENTRY_DSN-gated)
│   │   ├── telemetry/                       # Anonymous self-hosted telemetry
│   │   ├── version/                         # GET /api/v1/version — self-hosted "new version available" check
│   │   ├── model-deprecations/              # Model deprecation catalogue (daily fetch) + GET /api/v1/model-deprecations
│   │   ├── model-catalog/                   # Manifest model catalog client (5-min revalidation) + /api/v1/model-catalog/status, /refresh (self-hosted)
│   │   └── mcp/                             # Remote MCP server (OAuth 2.1 bearer, stateless per-POST, tools/ per domain)
│   └── test/                                # E2E tests (supertest)
├── frontend/
│   ├── src/
│   │   ├── index.tsx                        # Router setup (App + AuthLayout)
│   │   ├── components/
│   │   │   ├── AuthGuard.tsx                # Session check, redirect to /login
│   │   │   ├── GuestGuard.tsx               # Redirect authenticated users away from auth pages
│   │   │   ├── SocialButtons.tsx            # 3 OAuth provider buttons
│   │   │   ├── Header.tsx                   # User session data, logout
│   │   │   ├── Sidebar.tsx                  # Navigation sidebar
│   │   │   ├── SetupModal.tsx               # Agent setup wizard modal
│   │   │   └── ...                          # Charts, modals, pagination, etc.
│   │   ├── pages/
│   │   │   ├── Login.tsx, Register.tsx       # Auth pages
│   │   │   ├── ResetPassword.tsx            # Password reset flow
│   │   │   ├── Workspace.tsx                # Key grid/table at /keys + create key
│   │   │   ├── GlobalOverview.tsx, AgentOverview.tsx # Cross-key + per-key dashboards (split from one Overview.tsx)
│   │   │   ├── AgentDetail.tsx, AgentProviders.tsx   # Per-key detail shell (tabs) + provider connections
│   │   │   ├── MessageLog.tsx               # Paginated Requests log (legacy filename)
│   │   │   ├── Account.tsx                  # User profile (session data)
│   │   │   ├── Settings.tsx, SettingsAutofixSection.tsx, SettingsRecordingSection.tsx # Key settings + Autofix + request-recording toggles
│   │   │   ├── Routing.tsx, RoutingPanels.tsx, RoutingActions.tsx, RoutingDefaultTierSection.tsx, RoutingHeaderTiersSection.tsx, RoutingSpecificitySection.tsx, RoutingTierCard.tsx # LLM routing config (split by concern)
│   │   │   ├── Limits.tsx                   # Alert rule management — mounted at /keys/:agentName/guardrails ("Limits" tab)
│   │   │   ├── TagPage.tsx                  # /tags/:tagName/:tagValue — one tag pair: its keys, usage and tag limits
│   │   │   ├── Models.tsx, ModelCatalog.tsx # /models: the models of the account; /models/catalog: every model Manifest can serve
│   │   │   ├── ModelPrices.tsx              # Model pricing table
│   │   │   ├── Playground.tsx               # Prompt playground
│   │   │   ├── ConnectProvider.tsx          # Provider connection flow
│   │   │   ├── Providers.tsx                # /providers: the providers the account is connected to, and their connections
│   │   │   ├── providers/                   # ConnectionDetail.tsx (/models/connections/:id), ProvidersRedirect.tsx (former /providers/* addresses → /providers)
│   │   │   ├── Discovery.tsx                # Self-hosted discovery form (one-time, post-signup)
│   │   │   ├── Welcome.tsx                  # Post-signup welcome flow (+ welcome-helpers.ts)
│   │   │   ├── FreeModels.tsx               # Free model catalog
│   │   │   ├── Setup.tsx                    # First-run setup wizard
│   │   │   ├── Upgrade.tsx                  # Billing/plan upgrade page
│   │   │   ├── Help.tsx                     # Help page
│   │   │   ├── AgentLimitsRedirect.tsx, AgentMessagesRedirect.tsx # Legacy per-key URL redirects
│   │   │   ├── CliAuth.tsx                  # /cli/auth — approve a `mnfst login` browser request
│   │   │   ├── Consent.tsx                  # /consent — OAuth consent screen for MCP clients
│   │   │   └── NotFound.tsx                 # 404 page
│   │   ├── services/
│   │   │   ├── auth-client.ts               # Better Auth SolidJS client
│   │   │   ├── api.ts                       # API functions (credentials: include)
│   │   │   ├── providers.ts                 # ProviderDef list + SPECIFICITY_STAGES + STAGES
│   │   │   ├── model-display.ts             # Model display-name cache
│   │   │   ├── formatters.ts               # Number/cost formatting
│   │   │   ├── provider-utils.ts            # LLM provider helpers
│   │   │   ├── routing.ts, routing-utils.ts # Routing config helpers
│   │   │   ├── theme.ts                     # Theme management
│   │   │   ├── toast-store.ts               # Toast notification state
│   │   │   └── ...                          # setup-status, playground-store, pagination, sse, oauth-popup, etc.
│   │   ├── layouts/                         # Layout components
│   │   └── styles/
│   └── tests/
├── shared/                           # Shared TypeScript types + helpers (consumed by backend and frontend)
├── cli/                              # `mnfst` management CLI (private; bin/mnfst.js, commands/, generated provider catalog + skill content)
└── manifest/                         # Code-free shell package holding the canonical Manifest version (see Releases)
```

Beyond `packages/`, the repo root also carries:

- `integrations/n8n-nodes-manifest/` — the published n8n community node (`n8n-nodes-manifest` on npm); root-level `nodes/` and `credentials/` are identical mirrors of its sources for n8n's community-node scanner.
- `contracts/gateway/` — gateway API contract tests.
- `design-system/` — machine-readable design registry (generated `registry/components.json` + `registry/llms.txt`; generator `generate-registry.mjs`).
- `deploy/` — one-click deployment templates (apple-containers, aws, coolify, digitalocean, easypanel, fly, gcp, heroku, koyeb).
- `docs/` — `glossary.md` (canonical terminology contract), `autofix-self-healing-poc.md`, `model-parameters-schema.md`, `providers/subscription-based-providers.md`.
- One-click deploy manifests that the platforms read from the repo root, so they must stay there: `app.json` + `heroku.yml` (Heroku button; the image Dockerfile is `deploy/heroku/Dockerfile`), `render.yaml` (Render blueprint), `.do/deploy.template.yaml` (DigitalOcean button). The Railway template deploys the Docker Hub image and reads nothing from the repo.
- `.github/` also holds `CONTRIBUTING.md`, `CODE_OF_CONDUCT.md`, `SECURITY.md` and `codecov.yml` (GitHub and Codecov look there), to keep the root short. Don't add new files at the root unless a tool requires it there.

## Single-Service Deployment

The app deploys as a **single service**. In production, NestJS serves both the API and the frontend static files from the same port.

```bash
npm run build     # Turborepo: frontend (Vite) then backend (Nest)
npm start         # node packages/backend/dist/main.js — serves frontend + API
```

- API routes (`/api/*`, `/otlp/*`) are excluded from static file serving.
- Dev mode: Vite on `:3000` proxies `/api` and `/otlp` to backend on `:3001`.
- **Manifest Cloud** runs on Cloud Run (`manifest`, project `manifest-platform-457808`, `us-east4`) behind the shared Google HTTPS load balancer, with Cloud SQL Postgres on a private IP. Deploys are manual: run `.github/workflows/deploy.yml` from Actions → Deploy → Run workflow (keyless Workload Identity Federation; `mnfst/*` on `main` only). It builds `docker/Dockerfile.cloud` (the self-hosted `docker/Dockerfile` minus `VITE_MANIFEST_SELFHOSTED`, keep both in step), runs the `manifest-migrate` job, then swaps the service image. Env vars, secrets (Secret Manager) and scaling live on the service; it sets `MANIFEST_MODE=cloud`, `RUN_MIGRATIONS_ON_BOOT=false`, `TRUST_PROXY=2` (load balancer + Cloud Run hops) and `SHUTDOWN_DRAIN_MS=0`.

## Commands

### Starting the Dev Server

The backend requires a `.env` file at `packages/backend/.env` with at least `BETTER_AUTH_SECRET` (32+ chars). The `auth.instance.ts` reads `process.env` at import time, before NestJS `ConfigModule` loads `.env`, so env vars must be available to the Node process.

**Quick start (run these in parallel):**

```bash
# Backend. Preloads dotenv, because auth.instance.ts reads process.env at import time.
# Only transpiles: run `npm run typecheck` for type errors.
cd packages/backend && npm run start:dev

# Frontend
cd packages/frontend && npx vite
```

**Note:** `npm run dev` (turbo) starts the frontend but NOT the backend, because the backend's script is `start:dev` not `dev`. Start the backend separately as shown above.

### Seeding Dev Data

Set `SEED_DATA=true` in `packages/backend/.env` to seed on startup (dev/test only). This creates:

- **Admin user**: `admin@manifest.build` / `manifest` (email verification email is skipped if Mailgun is not configured — user is created but unverified)
- **Tenant**: `seed-tenant-001` linked to the admin user
- **Agent**: `demo-agent` with OTLP key `dev-otlp-key-001`
- **API key**: `dev-api-key-manifest-001`
- **Security events**: 12 sample events for the security dashboard
- **Requests and provider attempts**: Sample telemetry for the demo agent

Seeding is idempotent — it checks for existing records before inserting.

**Dev-login shortcut:** when running under the Vite dev server the login page shows a
prominent one-click **⚡ Sign in as dev** button that submits the seeded
`admin@manifest.build` / `manifest` credentials — no copy-paste. It's gated by
`import.meta.env.DEV`, so Vite strips the button and the credential literals from
production builds, and no password ever rides in a URL. See
`packages/frontend/src/pages/Login.tsx`.

**Minimal `.env` for development:**

```env
PORT=3001
BIND_ADDRESS=127.0.0.1
NODE_ENV=development
BETTER_AUTH_SECRET=<random-hex-64-chars>
DATABASE_URL=postgresql://myuser:mypassword@localhost:5432/mydatabase
API_KEY=dev-api-key-12345
MANIFEST_MODE=selfhosted
SEED_DATA=true
```

Generate a secret with: `openssl rand -hex 32`

**Database naming convention:** Always create uniquely-named databases to avoid overlapping other dev/test instances. Use the pattern `manifest_<context>_<random>` (e.g., `manifest_sse_49821`, `manifest_dev_83712`). Create databases via Docker:

```bash
docker exec postgres_db psql -U myuser -d postgres -c "CREATE DATABASE manifest_<name>;"
```

Then set `DATABASE_URL=postgresql://myuser:mypassword@localhost:5432/manifest_<name>` in `.env`.

```bash
# Production build + start (single server)
npm run build && npm start

# Tests
npm test --workspace=packages/backend          # Jest unit tests
npm run test:e2e --workspace=packages/backend  # Jest e2e tests
npm test --workspace=packages/frontend         # Vitest tests
npm test --workspace=packages/shared           # Jest unit tests
npm test --workspace=packages/cli              # Jest unit tests (mnfst CLI)
```

### Testing: run what you touched, CI runs everything

Do **not** run the full suites locally before a PR. Several agents share one small machine, so a full local run slows everyone down. CI runs every suite the PR needs and is the gate; `/commit-push-pr` waits for it. Locally, run the tests related to your change:

```bash
# Backend unit: specs that import the changed files (follows the import graph)
cd packages/backend && npx jest --findRelatedTests src/path/changed.ts src/path/other.ts
# Coverage of a file you changed, from its own spec (collectCoverageFrom is relative to Jest's rootDir, src/)
cd packages/backend && npx jest src/routing/x.spec.ts --coverage --collectCoverageFrom=routing/x.ts
# Frontend: tests that import the changed files
cd packages/frontend && npx vitest related src/path/Changed.tsx --run
# Backend e2e: only the specs of the area you changed (each file boots the whole backend)
cd packages/backend && npx jest --config ./test/jest-e2e.json test/tags
# Type check backend and frontend (e2e Jest transpiles without type-checking): sources + unit + e2e specs
npm run typecheck
# Or one of them
npm run typecheck --workspace=packages/backend
```

To keep a run cheap:

- Work with the specs you are changing, and run the "related" command once, at the end, without coverage. A widely imported file pulls in dozens of suites.
- Save the output of a long run to a file and search that file. Do not run the tests again with another `grep` or `tail`.
- Build the shared package with `npx turbo build --filter=manifest-shared`. Turbo shares its cache between the git worktrees of a checkout, so it is often already built.

`npm run typecheck` uses the native TypeScript 7 compiler (`typescript7` in the root manifest), which checks everything from scratch for less CPU than an incremental `tsc` run. CI and the builds stay on TypeScript 5 and have the last word: if the two disagree, run `npx tsc -p tsconfig.e2e.json` in `packages/backend` or `npx tsc --noEmit` in `packages/frontend`.

Run a full suite locally only when you changed the test infrastructure itself (Jest config, `test/helpers.ts`, a shared fixture) or when CI fails in a way you cannot reproduce with a targeted run.

How the suites are set up, and why:

- **e2e transpiles without type-checking** (`ts-jest` with `tsconfig.spec.json`, `isolatedModules`): each file boots the whole backend, and type-checking that graph in every worker was most of its cost. `tsc -p tsconfig.e2e.json` type-checks `src/` and `test/` once in CI instead. The unit suite type-checks in `ts-jest` only in CI: transpile-only emits `typeof X === "function" ? X : Object` decorator metadata, which Codecov counts as ~650 partial lines (project coverage −1.5%). A local unit run only transpiles (`packages/backend/jest.config.js`), `--coverage` included (same line coverage, slightly lower branch numbers), for about a quarter of the CPU and a third of the memory, so run the type check above as well: a passing local test does not prove the types are right. Local unit runs also use half the cores and keep their cache in `packages/backend/.cache/jest`, so it is on disk and goes away with the worktree.
- **Frontend tests run in 3 shards.** The required `frontend` check is a gate over the `Frontend tests` shards and `Frontend build` (type check and `vite build`). The gate uploads the coverage of all shards at once: Codecov fails `codecov/project` when it scores one shard alone.
- **e2e runs in parallel, one database per worker.** `test/global-setup.ts` creates `<db>_e2e_<run>_w<n>` from `DATABASE_URL` (default `mydatabase`, never read from `.env`), each worker points at its own, and `test/global-teardown.ts` drops them. Do not reintroduce `--runInBand`. Never hardcode a database name in a spec: read `process.env.DATABASE_URL`.
- **CI only runs the suites a PR touches** (`.github/scripts/ci-changes.cjs`): a frontend-only PR skips the backend jobs and the reverse; root manifests, `packages/shared/` and `ci.yml` run everything. A push to `main` is filtered the same way, against the commit before it; a weekly scheduled run and manual runs run everything. The required `Backend (PostgreSQL)` check is a gate over the `Backend unit` (3 shards), `Backend e2e` (2 shards) and `Backend build` (type check and `nest build`) jobs, which run in parallel. It merges the unit shards into one coverage report (`.github/scripts/merge-lcov.cjs`) before it uploads it. Codecov flags use `carryforward`, so a skipped suite keeps its last coverage.
- **Migration replay e2e specs run only when they can break**: the 8 specs listed in `MIGRATION_REPLAY_SPECS` (`ci-changes.cjs`) replay frozen migrations, so a PR runs them when `src/database/`, `src/entities/`, the e2e harness, those specs or any file they import (followed transitively) change. A new spec that only replays migrations belongs in that list; one that imports live services does not.
- **The jobs in `ci.yml` restore `node_modules` from the Actions cache** and run `npm ci` only when there is no cache for the current lockfile and `package.json` files.
- **Key features are tested from outside this repo** ([`mnfst/gateway-guard`](https://github.com/mnfst/gateway-guard)): the `Key features` check builds the PR's Docker image and runs black-box tests on it, from sign-up to budgets. They live there so that a PR here cannot remove a feature and its test together. When it is red, its summary page names the broken feature: fix the gateway. If the feature changed on purpose, say so in the PR and let the maintainer change the test there first. Never edit `key-features.yml` or `key-features-lock.yml` in a PR: the `Key features lock` check fails.

### Database Migrations

TypeORM migrations run automatically on app startup by default (gated by `RUN_MIGRATIONS_ON_BOOT`, default `true`). Schema sync (`synchronize`) is permanently disabled — all schema changes must go through migrations.

**Dev workflow:** modify entity → generate migration → commit both.

```bash
# Generate a migration after changing an entity
cd packages/backend
npm run migration:generate -- src/database/migrations/DescriptiveName

# Other migration commands
npm run migration:run       # Run pending migrations
npm run migration:revert    # Revert the last migration
npm run migration:show      # Show migration status ([X] = applied)
npm run migration:create -- src/database/migrations/Name  # Create empty migration
```

New migrations must be imported in `database/data-source-definitions.ts` and added to its `migrations` array.

**Important**: Always use unique timestamps for new migrations. Never reuse a timestamp from an existing migration file.

## Authentication Architecture

### Guard Chain

Three global guards run on every request (order matters):

1. **SessionGuard** (`auth/session.guard.ts`) — Checks `@Public()` first. If not public, validates the Better Auth cookie session via `auth.api.getSession()`. Attaches `request.user` and `request.session`.
2. **ApiKeyGuard** (`common/guards/api-key.guard.ts`) — Falls through if session already set. Otherwise reads the `X-API-Key` header and first looks it up against the tenant-scoped `ApiKey` entity (`api_keys` table, hashed with scrypt) — this is the primary multi-tenant credential path. Only if no DB match is found does it fall back to a timing-safe compare against the single `API_KEY` env var. Use `@Public()` to skip both guards.
3. **ThrottlerGuard** — Rate limiting.

`mnfst` CLI tokens are ordinary `api_keys` rows named `cli` (`CLI_KEY_NAME` in `auth/cli-auth.service.ts`), so they ride the `ApiKeyGuard` path with no special casing; the guard also enforces their sliding and absolute TTLs. The remote MCP route is `@Public()` because it carries its own credential (an OAuth 2.1 bearer) — see [Remote MCP server](#remote-mcp-server).

### Better Auth Setup

- **Instance**: `auth/auth.instance.ts` — `betterAuth()` with `emailAndPassword` + 3 social providers (Google, GitHub, Discord). Each provider only activates when both `CLIENT_ID` and `CLIENT_SECRET` env vars are set. Plugins: `jwt()` and `@better-auth/mcp`'s `mcp()` (the OAuth 2.1 authorization server for the remote MCP endpoint, resource-bound to `${BETTER_AUTH_URL}/api/v1/mcp`, scopes from `auth/mcp-scopes.ts`).
- **Account linking**: `accountLinking.trustedProviders` is `google` and `github` only. A trusted provider links to an existing account with the same address even when it reports the address as unverified; Discord hands out unverified addresses, so listing it let anyone sign in as the owner of an address (GHSA-vg49-25xv-c53v). Never add a provider there unless it only returns verified addresses. A Discord login with a confirmed address still links.
- **Mounting**: In `main.ts`, Better Auth is mounted as Express middleware at `/api/auth/*splat` **before** `express.json()` (it needs raw body control). NestJS body parsing is re-added after for all other routes.
- **Frontend client**: `services/auth-client.ts` — `createAuthClient()` from `better-auth/solid`.
- **Social login in dev**: OAuth callback URLs point to `:3001` (`BETTER_AUTH_URL`). Social login only works when accessing the app on port **3001** (production build), not on Vite's `:3000` dev server.

### Auth Types

```typescript
// backend/src/auth/auth.instance.ts
export type AuthSession = typeof auth.$Infer.Session;
export type AuthUser = typeof auth.$Infer.Session.user;

// Use in controllers:
@Get('something')
async handler(@CurrentUser() user: AuthUser) {
  // user.id, user.name, user.email
}
```

### CLI login (`mnfst login`)

`packages/cli/` is the `mnfst` management CLI: a thin wrapper over the `/api/v1` REST API (JSON on stdout, exit `0`/`1`, never interactive mid-task). One global tenant credential unlocks every command; per-agent `mnfst_*` keys are outputs only (written to `--key-file` paths with mode `0600`), never inputs. The package publishes to npm as `manifest` (`npm i -g manifest`, command still `mnfst`), and as `mnfst-gateway-cli`, its former name; from the monorepo, build with `npm run build --workspace=packages/shared && npm run build --workspace=packages/cli` and run `node packages/cli/bin/mnfst.js`. `packages/cli/README.md` is the user-facing reference; the repo also ships a `mnfst-cli` skill under `.claude/skills/`.

The default login is a browser flow, PKCE-protected so an intercepted code is useless without the verifier:

1. The CLI opens the dashboard at `/cli/auth` (`pages/CliAuth.tsx`) with a `state` and an S256 `code_challenge`.
2. The signed-in user approves; the page calls `POST /api/v1/cli/authorize` (session-only — an API key caller gets 403) and receives a short-lived code stored in `cli_auth_codes`.
3. The CLI exchanges it at `POST /api/v1/cli/token` (public — the code is the credential, with `state` + `code_verifier`) for a `cli` PAT in `api_keys`; `expiresAt` is ISO-8601 UTC.
4. `DELETE /api/v1/cli/token` revokes the calling PAT on `mnfst logout` (best-effort).

Non-interactive alternatives: `--token-stdin` or `--token-env`. The secret is never a CLI argument. `GET /api/v1/me` is the identity probe (`{ tenantId, userId, authMethod, expiresAt }`); it fails closed with 401 for the env `API_KEY` operator fallback because that credential attaches no tenant. Token lifetime: `CLI_TOKEN_TTL_DAYS` (sliding, default 30) capped by `CLI_TOKEN_ABSOLUTE_TTL_DAYS` (hard ceiling from issuance, default 90).

The CLI refuses HTTP redirects (so the key cannot leak cross-origin) and strips inherited `MANIFEST_AGENT_KEY` / `MANIFEST_API_KEY` from `mnfst run` children. `mnfst routing test` sends `User-Agent: mnfst-cli/<version>` so gateway caller attribution (`routing/proxy/caller-classifier.ts`, which also recognises the n8n node's `n8n-nodes-manifest/<version>` UA) can tell CLI test traffic apart from real agent traffic in request details.

### Remote MCP server

`POST /api/v1/mcp` (`mcp/mcp.controller.ts`) is a remote MCP server over stateless Streamable HTTP: a fresh `McpServer` per POST (`mcp-server.factory.ts`), closed when the request ends, so no session affinity is needed. GET and DELETE answer **405 + `Allow: POST`** as the spec requires for a stateless JSON transport (a 404 made clients log an error on every connect).

- **Auth**: the route is `@Public()` to skip the session/API-key guards, and `requireMcpAuth` from `@better-auth/mcp` is the real gate. Better Auth's MCP plugin is the authorization server (PKCE, resource-bound JWT access tokens, CIMD client identity, RFC 8414/9728 discovery). A missing or dead token answers 401 with `WWW-Authenticate: … resource_metadata=…`, which is how a client learns it must run OAuth. `mcp-auth.ts` maps the verified token's `sub` to a tenant through `TenantCacheService`, so tools are scoped exactly like the dashboard and CLI; a tenant-less user gets 401.
- **Availability**: MCP is on by default and off in two cases, both decided by `auth/mcp-availability.ts` before Better Auth is built: the operator set `MCP_ENABLED=false`, or the MCP resource (`${BETTER_AUTH_URL}/api/v1/mcp`) is not HTTPS and not loopback. The second case is **not** opt-in on purpose — `mcp()` validates its resource URL as it is constructed and throws, and that throw happens while `auth.instance.ts` is being imported, so an HTTP-only self-hosted install would refuse to boot at all (issue #2939). When MCP is off, `buildPlugins()` omits `mcp()` and `cimd()`, `app.module.ts` leaves `McpModule` unregistered so `/api/v1/mcp` does not exist, `main.ts` mounts `mountMcpUnavailable()` so the well-known paths answer a JSON 404 rather than the SPA shell, and the dashboard hides the MCP nav entry (`GET /api/v1/setup/status` carries `mcpEnabled`). `mcp-availability.ts` is a leaf module for the same reason `mcp-scopes.ts` is — it must be importable from the unit suite, which cannot load Better Auth's ESM.
- **Discovery**: `mcp-discovery.ts` (mounted in `main.ts`) serves the OAuth documents at the well-known **root** paths (`/.well-known/oauth-authorization-server`, `/.well-known/oauth-protected-resource[/api/v1/mcp]`) in addition to Better Auth's `/api/auth/.well-known/…`, because clients start from the MCP origin's root.
- **Consent**: `pages/Consent.tsx` at `/consent` is the OAuth consent screen.
- **Scopes**: `mcp:read` is required for every token; each `register*Tools()` returns before registering its write tools unless `operator.scopes` has `mcp:write`, so a read-only client never sees them (the server `instructions` string tells it to reconnect with the write scope). Revealing an ingest key also requires `mcp:write` because it is a live secret.
- **Tools** (`mcp/tools/*.tools.ts`): identity, agents (with their tags), tags (`manifest_tag_list`), the columns of the dashboard lists (`manifest_list_view_*`), the layout of the Overview page (`manifest_page_layout_*`), the store (`manifest_store_*`, and `manifest_model_uses`, `manifest_model_replace`, `manifest_model_replace_undo`), environment (+ a `doctor` that walks dependencies in order), providers (including custom providers), routing (status, fallbacks, Autofix, recording, custom/header tiers, per-tier model params), models/pricing, and the request ledger. The agent, tag, store and request tools declare a strict input schema (`z.strictObject`), so an unknown argument is an invalid-params error that names it, never silently dropped; the other tools still drop unknown arguments. They call the same services as the REST controllers through `McpToolDeps` (`tool-deps.ts`); `tool-result.ts` is the shared result envelope.
- **Testing**: `auth.instance.ts` is ESM-only and cannot load under Jest on Node 22, which is why the scope constants live in the leaf module `auth/mcp-scopes.ts` — import from there in guards, tools, and specs.

## Multi-Tenancy Model

```
User (Better Auth) ──→ Tenant ──→ Agent ──→ AgentApiKey (mnfst_*)
                                    │
                                    └──→ requests ──→ agent_messages (telemetry data)
```

- **Tenant** (`tenants` table): Created automatically on first agent creation. `tenant.owner_user_id` = `user.id` is the ONLY user→tenant link (resolved through `TenantCacheService`); `tenant.name` mirrors it for display until repurposed as a slug.
- **Agent** (`agents` table): Belongs to a tenant. Unique constraint on `[tenant_id, name]`.
- **AgentApiKey** (`agent_api_keys` table): One-to-one with agent. `mnfst_*` format key for OTLP ingestion.
- **ApiKey** (`api_keys` table): A separate, tenant-scoped credential (not per-agent) used for dashboard/API access — the primary key `ApiKeyGuard` checks. Distinct from `AgentApiKey`. `mnfst login` PATs are rows of this table named `cli`.
- **Onboarding flow**: `ApiKeyGeneratorService.onboardAgent()` creates tenant (if new) + agent + API key via three sequential inserts.

### Data Isolation

Every resource belongs to a tenant; users only authenticate and (optionally) appear as `created_by_user_id` audit metadata. Guards (SessionGuard/ApiKeyGuard) resolve the tenant once per request and attach a `TenantContext` (`{ tenantId, userId }`), injected in controllers via `@TenantCtx()`. All analytics queries filter by tenant via `addTenantFilter(qb, tenantId)` from `query-helpers.ts`. Never scope, key, cache, or authorize by user id.

### Provider access per key

Provider connections (`tenant_providers`) belong to the tenant; an agent routes only through the ones enabled for it (`agent_enabled_providers`, `GET/PUT/DELETE /api/v1/agents/:agentName/enabled-providers/:id`). Who gets a connection is decided once, when it becomes usable (`ProviderService.grantNewConnection`; issue #3220):

- **Connected for an agent** (`POST /api/v1/routing/:agentName/providers`, OAuth/device sign-ins, `mnfst provider connect --agent`, the MCP connect tool, an agent's own subscription report): that agent plus the reserved Playground agent only. A sibling agent's routes never reach a key added for another app.
- **Every agent**: `enableForAllAgents: true` on the connect body (MCP `all_agents`), a connect made through the Playground agent, `mnfst provider connect` without `--agent`, and tenant-level writes with no agent (`agentId = null`: custom provider definitions, the managed free provider). `POST /api/v1/providers/connections/:id/enable-all-agents` enables an existing connection on every agent (inactive ones and the Playground too): the Models page connects through the first key and calls it for what it added (`services/connection-access.ts`), and so does the CLI after a subscription sign-in without `--agent` (`commands/subscription-all-agents.ts`), since OAuth flows cannot carry the choice.
- **An agent key never widens its own access.** `POST /api/v1/routing/subscription-providers` (agent key only) creates a subscription connection the tenant does not have yet. It leaves an existing one alone: no grant, no reactivation, and a reported token is stored only on a connection that is active and already enabled for that key (`ProviderService.agentMayReportSubscriptionToken`, GHSA-v8hc-7jq9-w323).
- **Reconnecting a disconnected row** is granted the same way (a disconnect deletes its access rows). Rotating or relabelling an active row keeps every agent's current access.
- **A new agent** starts with every usable connection the tenant already has (`enableAllProvidersForAgent`); turn off the ones it must not use on the key's Providers tab.

### Store

The Models page (`/models`) shows **the models of the account and no other**: the lines of the providers it is connected to, on or off, so a model turned off stays in the list and is turned on again from there. The **model catalog** (`/models/catalog`, the same page with `catalog`; no sidebar entry, opened with "Browse the model catalog") shows every model Manifest can serve. Neither has tabs, and no copy says "Active" or "All": a provider is connected, a model is on or off. Both show **one line per model and provider** (`filterModelOffers()` in `packages/shared/src/store-filters.ts`, which holds each filter on the line, so "OpenRouter" keeps only the OpenRouter lines). A line ends with **Get** when no connection serves it, and a switch once one does (`services/offer-switch.ts`); turning a model off that a route uses sends nothing and opens the models of that connection with the model unticked (`?panel=models:<connection>~off:<model>`), where **Fix N issues** says what replaces it. Its columns are the `models` list view, arranged like the Keys list and the Requests log. The code calls it the store, because it is built to hold other kinds of items later (`StoreItemKind`); only models exist today.

- **Adding a kind of item** (an MCP server, a skill…): add its id to `STORE_ITEM_KINDS` and an item type extending `StoreItemBase` to the `StoreItem` union (`packages/shared/src/store.ts`), then the type checker asks for its entry in `STORE_KIND_LINKS` (`services/store-kinds.ts`: its label in the sidebar and its address) and in `STORE_PRODUCTS` (`components/store/StoreItemProduct.tsx`: a `StoreKindDefinition` that gives its description, facts, Get action, tabs and sections). The product page itself, `components/store/StoreProduct.tsx`, does not change. The sidebar lists the kinds that exist and nothing else: never add a "coming soon" entry for a kind to come.
- **The rules live once, in `packages/shared/src/store.ts` and `store-filters.ts`**: what an item and an offer are, `resolveModelIdentity()` (which provider ids are the same model), and `filterModels()`. The API, the CLI (`mnfst store list|show|keys`) and the MCP tools (`manifest_store_list`, `manifest_store_get`, `manifest_store_keys`) filter on the server with them; the dashboard loads the whole list and filters in the browser.
- **An item's id (`anthropic/claude-opus-5-5`) is for display only.** A route always keeps the provider's own model id, which each offer carries. Two names that differ by more than a host's notation stay two models.
- **The list** (`store/store-catalog.service.ts`) comes from Manifest's [model catalog](#model-catalog), and from nothing else: its providers (`ProviderCatalogService.list()`, so the bundled list while no catalog is loaded), in its order, each with the models a new connection would get (`catalogAdditions()` with an empty list, so the same rules decide). A provider the catalog does not list is not in the store, whatever this gateway knows about it; a connection closed to new accounts and a local server are not something to get. The lists the gateway carries (models.dev, OpenRouter, the plans) only stand in for a connection the catalog gives no model for: one whose list depends on a region, or any of them while no catalog is loaded. For a connected provider, the connection's own list replaces the public one, and that list is the one the routes read (`ModelDiscoveryService.connectionModels()`: what the connection stored, then what the catalog adds), so the Models page, the choice of models, the limits of keys and the proxy never disagree on what a connection serves.
- **The public catalogue** (`GET /api/v1/public/store/models[/:maker/:slug]`, `store/public-store.controller.ts`) is the same list with no account: `@Public()`, built by `listPublicModels()` and cached in memory for 5 minutes, or until a new model catalog version loads (`Cache-Control: public`). Its items go through `toPublicModel()` (`packages/shared/src/store.ts`), which keeps no connection, no `request_model` and no `active`; its query (`PublicModelsQueryDto`) has no account filter. The site's store pages read it. A "Get" link opens `/get/model/<maker>/<slug>` in the dashboard (`pages/GetModel.tsx`): it remembers the model page in the browser (`services/pending-destination.ts`, one day), so it opens after sign-in, sign-up, the welcome steps, setup and discovery (`App.tsx`).
- **The product page of a model** is `components/store/StoreProduct.tsx` with the model's definition (`modelKind` in `ModelProduct.tsx`), shown in the right panel (`?panel=model:<id>`) and at `/models/:maker/:slug`. **A line of the list opens the model from that line's provider** (`?panel=model:<id>~<auth>:<provider>:<model>`, `/models/:maker/:slug?from=<auth>:<provider>:<model>`; `offerKey()`, `modelView()` and `modelHref()` in `services/model-product.ts`): the page then shows that offer's price, context and usage, the keys whose routes go through it (`servedBy()`), the **Name to send** with a copy button in a card of its own, a **Provider** block with what is about the provider and nothing else (its logo and name, how it is paid, a "Connection name" tag per connection, and Connected or not), and last **Providers with this model**, the table of every offer with its connection names and its status, where another provider's name opens its own page. No "Your last 30 days" there, which the Usage tab holds. An offer the model no longer has shows the whole model. It opens with a card of the opposite colour (the model's logo on a tile, its name, what it is, the button on the left under them, with an arrow; no provider there), then the facts side by side, where what it returns and its features are tags with their icon. On the page of an offer a connection serves, the dark card holds the **Status** of the model at the end of the line of its name (the word Status and the switch, no "On" or "Off" written; `status` of `StoreProductParts`), which turns it on and off, so no Get shows there and a model that is off has no button. Its button says **Get this model** until the model is active (it takes an offer a connection already serves, else the maker's own, else the cheapest to pay per use: `chooseOffer()` in `services/model-product.ts`), then **Use this model** while no key uses it (`RouteModelPanel`, `?panel=route:<id>`: "Choose a key" among cells like the providers of the connect panel, a provider when several serve it, then "Quick setup", main model or last fallback of the default tier, with Undo, and a link to the routing page of the key for any other place), then no button; never "Install". Its tabs are About and Usage (when a key uses the model or it served requests in the last 30 days; no count on the tab). There is no Setup tab: a key is set up on the key, not on a model. On the page of the whole model, "Get it from" has one line per offer with the same Get or switch as the list (`OfferAction`), and its 30 days usage, so a connection removed since still shows. It shows published facts only: no rating, no review, and "Not published" where a source is missing. An offer's `request_model` is what a caller writes in `model`.
- **Who uses a model** (`GET /api/v1/models/:maker/:slug/keys`, `StoreKeysService`): each key with the routes that name the model (`RouteUsagesService`, the one reader of every stored route) and the requests that call it by name.
- **Replacing a model** (`GET /api/v1/models/usages`, `POST /api/v1/models/replace`, `POST /api/v1/models/replace/undo`; `ModelUsesService`, `ModelReplaceService`): every use of a model (route, fallback, custom tier, the requests that name it, an earlier redirect) takes another model, all in one transaction, or none. The suggestions are rules, never AI: `suggestReplacement()` in `packages/shared/src/model-replace.ts` takes an active model the key may use that returns the same things, reads as much and has the same features, then the same way to pay, then the closest price. A model already in the rule is not repeated, and parameters saved for the old model do not follow. `dry_run` answers what would change; the answer's `undo` puts everything back unless the routing changed since (409). The dashboard does it in `ReplaceModelPanel` (`?panel=replace:<store id>`), the CLI with `mnfst models replace|undo-replace`.
- **Nothing breaks a route without saying so** (`ModelImpactService`, `lostUses()` in `packages/shared/src/model-impact.ts`): turning models off on a connection (`PATCH /models/selection`, `PUT /providers/connections/:id/models`) or narrowing the limit of keys (`PATCH /agent-models`) answers 409 with the uses it would leave without their model, unless the same body carries `replacements`, `replace_with` (a store id, or `null`) or `without_replacement: true`. The replacements are written in the same transaction (`ModelReplaceService.apply`), and the answer carries `changes` and `undo`. A route that had already lost its model does not count. The dashboard shows **Fix N issues** in place of Save (`services/model-impact.ts`, `FixIssues`); the CLI takes `--replace-with` and `--no-replacement`; the MCP update tools take `replace_with` and `without_replacement`. An undo restores the models first with `without_replacement`, then calls the replace undo.
- **The Usage tab of a model** (`components/store/ModelUsage.tsx`, `GET /api/v1/models/:maker/:slug/overview?range=&provider=&auth_type=&connection=&agent=`, `ModelOverviewService`) is the overview of one model: figures, a chart per key and the keys that use it, over 24 hours, 7 or 30 days, for every connection or one, for every key or one, and for one provider and way to pay on the page of an offer. It shows when a key uses the model or when the model served requests in the last 30 days. Its blocks are the `model_overview` page layout. On the page of the whole model, a line of "Your last 30 days" opens it on that connection. A key's line ends with **Manage** and opens the key's routing with the cards that hold the model pointed at for 3 seconds (`?highlight=<tier or custom tier name>,…`, `services/route-highlight.ts`).
- **Usage** (`GET /api/v1/models/usage`) is a separate, slower read: `{ models, connections }`, over 30 days. It has dollars for API keys and tokens for subscriptions and local models; never add the two.
- **Getting a model** (`?panel=get:<auth>:<provider>:<model>`, `ConnectPanel`) connects its provider with that model only, then opens `?panel=models:<connection>:<model>` (`ChooseModelsPanel`), where the person adds others. The rules of that draft (filters never untick, undo, reset) are in `services/model-choice.ts`. The dashboard connects a key with `verify: true`: the server asks the provider first and answers 400 without saving when it refuses the key (401). The CLI and the API do not verify unless asked.
- **The Providers page** (`/providers`, `pages/Providers.tsx`) lists the providers the account is connected to and nothing else, in a table: one line per connection (its provider, its name, how it is paid, its state, "12 of 40 models on", its 30 days usage; `services/provider-groups.ts`), so a provider with a key and a subscription has two lines. No cards. The provider's name opens the connection's own page (`/models/connections/:id`) and the menu of a line holds Choose models, the repair (`repairAction()`: Replace key, Sign in again, Reconnect or Edit), **Add a key** and **Add a subscription** where the provider has that way, and Remove. **Add a provider**, in the page header, opens the right panel (`ConnectPanel`, `?panel=add`), which goes by steps: how to connect (API key, Custom provider, Local, Subscription, in that order; `CONNECT_WAYS` in `ProviderChoices.tsx`), then the provider among the ones the catalog offers that way (`?panel=add:<auth type>`, with a search), then its form, with the fields it always had. Once connected, the last step (`?panel=connected:<connection>`) says that every model of the new connection is on, with **Done** and a link to the Models page filtered on its provider (**Manage its models**, `?provider=<id>`), where models are turned off. A connection made to get one model skips that step. The Models page opens the same panel from **Add models**, titled "Add models" (`addTitle`); the first step is headed "Provider connection" everywhere. An empty list of the store is a card with a dashed border (`.store-page__empty`) that says why it is empty: no provider connected yet, none connected the way a ticked "Paid by" asks ("No local provider yet", with **Add a provider** opening that way), or no model that matches. On the Models page a connection is still a filter (`?connection=<id>`): `services/connections.ts` holds what the dashboard says about one, its state included (`connectionProblem()`), and `ConnectionBand` acts on the one picked.
- **The sidebar is one flat list with no section heading**: Overview, Requests, Keys, the kinds of the store (Models today), Providers, Playground, then MCP server and CLI after a separator, since they are set up once. No "+ Add" link and no section name there. The former provider pages (`/providers/subscriptions`…) redirect to `/providers` (`pages/providers/ProvidersRedirect.tsx`). In UI copy an API key connection is "Pay per use", never "Usage-based". In the store, the way a provider is paid ("Pay per use", "Subscription", "Local") is a tag that leans while its text stays upright (`components/store/PayTag.tsx`).
- **An account without a key can connect a provider**: the dashboard then goes through the Playground agent, which the connect, OAuth and custom provider routes accept (`allowPlayground`).

### Right panel

A detail opens in a panel on the right of its list, and has a page of its own (the ⤢ link). `components/ui/SidePanel.tsx` is the only panel: `PanelShell` is the frame (dialog role, focus, Escape; `RequestDrawer` uses it with its own content), `SidePanel` adds the header, body and footer. What it shows lives in the address (`usePanel()` in `services/panel.ts`, `?panel=model:<id>`), so the browser's back button goes back through its views and closes it. Go deeper inside the panel (`panel.push`), never open a dialog over it. Going further and coming back slide the content of the panel (`onPanelLeave()` and `takePanelDirection()` in `services/panel.ts`, played by `PanelShell`): it leaves to the left and the next view comes from the right, and the reverse on Back; nothing moves for someone who asked for less motion. A view that left and is kept (unsaved changes, Keep editing) shows again after 300 ms. **Every right panel has one width, the one of the detail of a request** (55% of the screen, 650px at least; `.drawer`): never add a narrower one. A bulk change is a draft: `createUnsavedGuard()` asks before it is lost, whatever the way out, in a modal at the center of the screen (`UnsavedQuestion`: Discard on the left, Keep editing and Save on the right), the one dialog that opens over a panel. A small change saves at once.

### Model access

Which model a request may use is decided at two levels. The rules live once, in `packages/shared/src/model-access.ts`; use its helpers, never redo them.

- **Account**: `tenant_providers.model_selection` holds the models the account uses on one connection (`{ models, initial, known }`; `known` is every model listed at the last choice, so a later one can be told as new). `PATCH /api/v1/models/selection` changes it, for several connections at once or for none; `GET/PUT /api/v1/providers/connections/:id/models` reads and replaces it for one (`mnfst provider models get|set`, MCP `manifest_provider_models_*`). `models` on every connect route (keys, OAuth, device codes) saves the choice with the connection, so the other models are never on, not even for a moment. It is a column of its own because a refresh replaces the whole of `cached_models`. A model the provider adds later is off and counted as new (`is_new`) for an account that chose, until it turns it on. A model Manifest's catalog adds later is on at once, as it is for an account that never chose, and still counted as new until the next choice, where it can be turned off (`withCatalogModels()`; every reader of a choice goes through `ModelDiscoveryService.selectionOf()`, never `model_selection` directly). What the catalog adds on the day of the first choice is part of that choice, so "Get" one model leaves the others off. A key with a limit still gets nothing by itself. The "Refresh models" button of a connection's card (`ConnectionBand`) is hidden where the catalog completes the list (`modelsFromCatalog`).
- **Key**: `agents.allowed_models` holds the only `(provider, authType, model)` a key may use. `KeyLimitsService` (`store/`) reads and changes it: `GET/PATCH /api/v1/agent-models`, `mnfst agent models get|set`, MCP `manifest_agent_models_*`, and **Limit models** on the Keys page (`?panel=limit:<key>,…`). Several keys change together or not at all. A limited key never gets a model by itself; `announceModels()` (`services/key-limits.ts`) says so when models are turned on.
- **Every path to a model asks `ProviderKeyService.refusedBy()`** (`routing-core/model-access.ts`): a model named in the request, the default model, tiers, task types, fallbacks, an Autofix rename, the Playground. A refused fallback is skipped; with no model left the request gets `M304` and no provider is contacted. A connection the model is off on is skipped for another connection of the same provider. A provider can run other models a body names (`models` on OpenRouter, `fallbacks` and tools on Anthropic, a tool on the Responses API): `proxy/named-models.ts` leaves out or refuses them. The Playground agent has no limit: only the account's choice applies. A new way to reach a model needs the check and a case in `test/key-limits.e2e-spec.ts`.
- **`NULL` means everything**, future models included. Every row that existed before these columns is `NULL`, so an upgrade changes nothing. An empty list means none.
- `model_redirects` sends the requests of one key that name a replaced model to another one, since the name is written in the agent's own code. A header tier still wins over it. The attempt is recorded with `routing_reason = 'redirect'` and the request keeps the asked name in `requested_model`, so Requests shows both (`ModelRedirectsService`, `proxy.service.ts` `redirectRouting()`).
- `tenant_providers.removed_at` marks a connection the user removed: no credential left, history kept. The unique index on a connection's name skips these rows, so the name can be used again.
- **Routing says which connection serves each model** (`components/RouteKeyChip.tsx`): the primary and every fallback of a tier or custom tier show "via <connection>", or "via first available" when several connections of the provider can serve an unpinned route (the proxy then takes the first one, by priority, that serves the model: `ProviderKeyService.selectProviderKey`). The menu pins one (`keyLabel` on the route) or takes the pin off. A chain may hold one model once per connection, and a rename rewrites every pin (`ProviderService.relabelOverrides`).
- **Removing a connection has one behaviour** (`DELETE /api/v1/providers/connections/:id`, `ConnectionRemovalService`, `ProviderService.markRemoved()`): the last key of a provider, one of several, a subscription, a local model or a custom provider all get `removed_at`, `is_active = false`, `api_key_encrypted = NULL` and no `agent_enabled_providers` rows; the row, its id and its `agent_messages` stay. A custom provider whose last connection goes gets `custom_providers.removed_at` too: its row stays to name the requests it served, and its name and alias are free again (the unique indexes skip removed rows). In observability, attempts are counted by connection (`agent_messages.tenant_provider_id`), never by name, so a connection made again under a removed one's name starts with no history: the **Provider connections** block of the Overview (`GET /api/v1/overview/autofix-per-provider` carries `connection_id`, `removed_at`, `provider_name` and `cost_usd`) hides the removed ones that served requests in the period behind one line (`components/RemovedConnections.tsx`, `services/connection-reliability.ts`), and `GET /api/v1/providers?include_removed=true` adds the removed connections that still carry attempts, for the connection filter of Requests. The legacy routes (`DELETE /api/v1/routing/:agent/providers/:provider`, OAuth revokes) reach the same `markRemoved()`. The route goes through `ModelImpactService` like a change of models: 409 with the uses, unless the body carries `replacements`, `replace_with` or `without_replacement`. Every lookup that reaches a connection by name or grants access to it skips removed rows, so a reconnect creates a new row, and an agent's subscription report never revives one (the removed row still counts as "the tenant has it"). `DELETE /api/v1/providers/connections/:id/history?confirm=true` erases the attempts of a removed connection and the row itself; nothing else deletes history. In the dashboard, a removed connection's line in the Provider connections block has **Erase history**, which asks first in a modal (`EraseHistoryModal` in `components/RemovedConnections.tsx`); the line then leaves the list at once (`markErased()`), since the server keeps its answers for 30 seconds. The dashboard removes through `RemoveConnectionPanel` (`?panel=remove:<id>`), the CLI with `mnfst provider disconnect`, the MCP server with `manifest_provider_disconnect`.

## API Endpoints

| Method                    | Route                                                                                           | Auth                                      | Purpose                                                                                                                                                                                                                                           |
| ------------------------- | ----------------------------------------------------------------------------------------------- | ----------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| GET                       | `/api/v1/health`                                                                                | Public                                    | Health check                                                                                                                                                                                                                                      |
| ALL                       | `/api/auth/*`                                                                                   | Public                                    | Better Auth (login, register, OAuth, sessions)                                                                                                                                                                                                    |
| GET                       | `/api/v1/overview`                                                                              | Session/API Key                           | Dashboard summary                                                                                                                                                                                                                                 |
| GET                       | `/api/v1/tokens`                                                                                | Session/API Key                           | Token usage analytics                                                                                                                                                                                                                             |
| GET                       | `/api/v1/costs`                                                                                 | Session/API Key                           | Cost analytics                                                                                                                                                                                                                                    |
| GET                       | `/api/v1/agents`                                                                                | Session/API Key                           | Agent list with sparklines                                                                                                                                                                                                                        |
| POST                      | `/api/v1/agents`                                                                                | Session/API Key                           | Create agent + API key                                                                                                                                                                                                                            |
| GET                       | `/api/v1/agents/:agentName`                                                                     | Session/API Key                           | Single agent detail                                                                                                                                                                                                                               |
| GET/POST                  | `/api/v1/agents/:agentName/duplicate*`                                                          | Session/API Key                           | Duplicate agent (preview + confirm)                                                                                                                                                                                                               |
| DELETE                    | `/api/v1/agents/:agentName`                                                                     | Session/API Key                           | Delete agent                                                                                                                                                                                                                                      |
| GET                       | `/api/v1/agents/:agentName/key`                                                                 | Session/API Key                           | Get agent API key                                                                                                                                                                                                                                 |
| POST                      | `/api/v1/agents/:agentName/rotate-key`                                                          | Session/API Key                           | Rotate API key                                                                                                                                                                                                                                    |
| POST                      | `/api/v1/agents/ensure-default`                                                                 | Session/API Key                           | Give a new account its `default` key (creates the tenant if needed); `{ agent: null }` when it already has, or had, a key                                                                                                                         |
| POST                      | `/api/v1/agents/:agentName/test-request`                                                        | Session/API Key                           | Send one real request through the key (same as `manifest_routing_test`); a failure answers `{ ok: false, error }`                                                                                                                                 |
| PATCH                     | `/api/v1/agents/:agentName`                                                                     | Session/API Key                           | Rename, set category/platform, replace tags (`tags`) or change them (`set_tags` / `unset_tags`)                                                                                                                                                   |
| GET                       | `/api/v1/tags`                                                                                  | Session/API Key                           | Every tag name of the tenant with its values, key counts and `last_seen_at` (when a key was last given the pair)                                                                                                                                  |
| GET                       | `/api/v1/tags/:name/:value`                                                                     | Session/API Key                           | One tag pair: the keys that carry it, first/last seen; 404 when no key or request ever used it                                                                                                                                                    |
| POST                      | `/api/v1/agent-tags/bulk`                                                                       | Session/API Key                           | Set and unset tags on up to 500 keys in one transaction (`unset` at most 20 names)                                                                                                                                                                |
| GET/PATCH                 | `/api/v1/agent-models`                                                                          | Session/API Key                           | The models each key may use (`?agent=` repeats; every key by default), and the ones to choose from. PATCH `{ agents, models \| null }` or `{ agents, add, remove }`, all keys or none                                                             |
| GET/POST                  | `/api/v1/models/usages`, `/api/v1/models/replace`, `/api/v1/models/replace/undo`                | Session/API Key                           | Where keys use a model (`?model=` or `?agent=`) and what can take its place; replace it everywhere or use by use, all or nothing (`dry_run`), and undo                                                                                            |
| GET/PATCH/DELETE          | `/api/v1/list-views/:list`                                                                      | Session/API Key                           | The columns of a dashboard list (`keys` or `requests`): GET answers the columns shown and hidden, PATCH applies one action (`hide`, `show`, `rename`, `move`), DELETE resets. Every tag name is a column unless hidden                            |
| GET/PUT/PATCH/DELETE      | `/api/v1/page-layouts/:page`                                                                    | Session/API Key                           | The layout of a dashboard page (`overview`, `key_overview`), a grid of 12 columns: GET answers the blocks shown and hidden with their width, PUT saves a whole layout, PATCH applies one action (`hide`, `show`, `move`, `resize`), DELETE resets |
| GET                       | `/api/v1/messages`                                                                              | Session/API Key                           | Paginated Requests log (legacy route name)                                                                                                                                                                                                        |
| GET/PATCH/DELETE          | `/api/v1/messages/:id/*`                                                                        | Session/API Key                           | Request details, feedback, miscategorized flag (legacy route name)                                                                                                                                                                                |
| GET                       | `/api/v1/security`                                                                              | Session/API Key                           | Security score + events                                                                                                                                                                                                                           |
| GET                       | `/api/v1/models`                                                                                | Session/API Key                           | The store: every model with its offers and the connections of the account that serve it. Filters: `search`, `active`, `maker`, `provider`, `auth_type`, `connection`, `feature`, `output`, `min_context`, `max_input_price`                       |
| GET                       | `/api/v1/models/:maker/:slug`                                                                   | Session/API Key                           | One model of the store                                                                                                                                                                                                                            |
| GET                       | `/api/v1/public/store/models`, `/api/v1/public/store/models/:maker/:slug`                       | Public                                    | The store without an account: every model and its offers, no connection, no usage. Same filters as `/api/v1/models` minus `active` and `connection`; cached 5 minutes                                                                             |
| GET                       | `/api/v1/models/:maker/:slug/keys`                                                              | Session/API Key                           | Every key seen from one model: the routes that use it, the requests that call it by name, and whether the key can use it                                                                                                                          |
| PATCH                     | `/api/v1/models/selection`                                                                      | Session/API Key                           | Turn models on and off on connections: `{ changes: [{ connection_id, models?, activate?, deactivate? }] }`, all or nothing; `models: null` means every model                                                                                      |
| GET/PUT                   | `/api/v1/providers/connections/:id/models`                                                      | Session/API Key                           | The models of one connection with `active` and `is_new`; PUT `{ models: string[] \| null }` replaces the choice, `null` means every model                                                                                                         |
| DELETE                    | `/api/v1/providers/connections/:id`, `/api/v1/providers/connections/:id/history`                | Session/API Key                           | Remove a connection: its key is erased, its history stays (409 with the uses unless the body says what replaces them). `/history?confirm=true` erases what a removed connection served                                                            |
| GET                       | `/api/v1/models/:maker/:slug/overview`                                                          | Session/API Key                           | What the account did with one model over `range` (`24h`, `7d`, `30d`), for one `provider` and `auth_type`, `connection` or `agent` if asked: totals, each key, each connection, and a series per key                                              |
| GET                       | `/api/v1/models/usage`                                                                          | Session/API Key                           | Usage over 30 days of each model, per connection, and of each connection                                                                                                                                                                          |
| GET                       | `/api/v1/model-prices`                                                                          | Session/API Key                           | Model pricing list                                                                                                                                                                                                                                |
| GET                       | `/api/v1/free-models`                                                                           | Session/API Key                           | Free LLM model catalog                                                                                                                                                                                                                            |
| GET                       | `/api/v1/agent/usage`                                                                           | Bearer (mnfst\_\*)                        | Token usage for the calling agent                                                                                                                                                                                                                 |
| GET                       | `/api/v1/agent/costs`                                                                           | Bearer (mnfst\_\*)                        | Cost data for the calling agent                                                                                                                                                                                                                   |
| GET                       | `/api/v1/overview/*`                                                                            | Session/API Key                           | Overview timeseries/breakdown sub-endpoints                                                                                                                                                                                                       |
| GET                       | `/api/v1/providers` / `/api/v1/providers/usage`                                                 | Session/API Key                           | Connected provider list + usage                                                                                                                                                                                                                   |
| GET                       | `/api/v1/provider-analytics/*`                                                                  | Session/API Key                           | Per-provider analytics                                                                                                                                                                                                                            |
| GET                       | `/api/v1/errors/breakdown`                                                                      | Session/API Key                           | Error breakdown analytics                                                                                                                                                                                                                         |
| GET/PATCH                 | `/api/v1/billing/*`                                                                             | Session/API Key                           | Billing status, light `plan` endpoint, email preferences (Stripe)                                                                                                                                                                                 |
| GET/POST                  | `/api/v1/autofix/status` / `.../enable-all`                                                     | Session/API Key                           | Workspace Autofix coverage + API-only fleet enable (no dashboard caller)                                                                                                                                                                          |
| GET                       | `/api/v1/overview/autofix-*`                                                                    | Session/API Key                           | Autofix analytics (stats, timeseries, per-agent/provider/model)                                                                                                                                                                                   |
| POST                      | `/api/v1/discovery/complete`                                                                    | Session/API Key                           | Best-effort self-hosted discovery submission forwarded to Peacock, with the telemetry `install_id` when telemetry is on                                                                                                                           |
| GET                       | `/api/v1/internal/crm-metrics*`                                                                 | Public (`x-internal-secret` header)       | **Cloud only.** Autofix-healed user cohort, pivot waitlist claims, and corporate signups, for the outreach CRM (`CRM_METRICS_SECRET`)                                                                                                             |
| GET/PUT/DELETE            | `/api/v1/agents/:agentName/enabled-providers*`                                                  | Session/API Key                           | Per-agent provider enable/disable + impact preview                                                                                                                                                                                                |
| GET/POST/PATCH/DELETE     | `/api/v1/notifications/*`                                                                       | Session/API Key                           | Notification rules CRUD + email provider config                                                                                                                                                                                                   |
| GET                       | `/api/v1/notifications/tag-rules`                                                               | Session/API Key                           | Tag limits that can block a key's requests (`?agent_name=` required), read-only on its Limits tab                                                                                                                                                 |
| GET/POST/PUT/PATCH/DELETE | `/api/v1/routing/:agentName/*`                                                                  | Session/API Key                           | Routing config (tiers, providers, model-params, header-tiers, custom-providers, specificity, autofix, recording, etc.)                                                                                                                            |
| GET/PATCH                 | `/api/v1/routing/:agentName/tiers/:tier/model-params`                                           | Session/API Key                           | Model params addressed by tier (`default` or a custom tier name) + `?model=` (defaults to the tier primary); backs `mnfst routing params` and the MCP `manifest_routing_params_*` tools. Writes the same rows as the scope-keyed `…/model-params` |
| POST                      | `/api/v1/routing/ollama/sync`                                                                   | Session/API Key                           | Sync Ollama models                                                                                                                                                                                                                                |
| GET                       | `/api/v1/routing/pricing-health`                                                                | Session/API Key                           | OpenRouter pricing sync health                                                                                                                                                                                                                    |
| POST                      | `/api/v1/routing/pricing/refresh`                                                               | Session/API Key                           | Force pricing cache refresh                                                                                                                                                                                                                       |
| GET/POST/DELETE           | `/api/v1/oauth/:provider/*`                                                                     | Session/API Key                           | OAuth flows (Gemini, OpenAI, Anthropic, xAI, Kiro, MiniMax)                                                                                                                                                                                       |
| POST                      | `/api/v1/routing/resolve`                                                                       | Bearer (mnfst\_\*)                        | Model resolution                                                                                                                                                                                                                                  |
| POST                      | `/api/v1/routing/subscription-providers`                                                        | Bearer (mnfst\_\*)                        | Subscription provider config                                                                                                                                                                                                                      |
| GET                       | `/api/v1/setup/status`                                                                          | Public                                    | First-run setup status                                                                                                                                                                                                                            |
| POST                      | `/api/v1/setup/admin`                                                                           | Public                                    | Create initial admin user                                                                                                                                                                                                                         |
| GET                       | `/v1/models`                                                                                    | Bearer (mnfst\_\*)                        | Available model list (proxy)                                                                                                                                                                                                                      |
| POST                      | `/v1/chat/completions`                                                                          | Bearer (mnfst\_\*)                        | LLM proxy (OpenAI-compatible)                                                                                                                                                                                                                     |
| POST                      | `/v1/responses`                                                                                 | Bearer (mnfst\_\*)                        | LLM proxy (OpenAI Responses API)                                                                                                                                                                                                                  |
| POST                      | `/v1/messages`                                                                                  | Bearer (mnfst\_\*)                        | LLM proxy (Anthropic Messages API)                                                                                                                                                                                                                |
| POST                      | `/chat/completions`                                                                             | Public                                    | Structured 404 pointing callers at `/v1/chat/completions` (missing `/v1` basePath — not a proxy alias)                                                                                                                                            |
| ALL                       | `/otlp/v1/*`, `/v1/{traces,metrics,logs}`                                                       | Public                                    | Structured **410 Gone** — OTLP ingest is removed (`otlp-deprecated.controller.ts`)                                                                                                                                                                |
| GET/POST/PATCH            | `/api/v1/playground/*`                                                                          | Session/API Key                           | Playground runs (run, list, star, mark best)                                                                                                                                                                                                      |
| GET                       | `/api/v1/events`                                                                                | Session                                   | SSE real-time events                                                                                                                                                                                                                              |
| GET                       | `/api/v1/github/stars`                                                                          | Public                                    | GitHub star count                                                                                                                                                                                                                                 |
| GET                       | `/api/v1/version`                                                                               | Session/API Key                           | Running version + latest GitHub release for the self-hosted update badge (24h cache; off in cloud)                                                                                                                                                |
| GET                       | `/api/v1/provider-catalog`                                                                      | Session/API Key                           | Providers the dashboard offers (from the model catalog)                                                                                                                                                                                           |
| GET/POST                  | `/api/v1/model-catalog/status`, `/api/v1/model-catalog/refresh`                                 | Session/API Key                           | Catalog version this install holds; POST checks for a new version now (self-hosted only, 404 on Cloud)                                                                                                                                            |
| GET                       | `/api/v1/model-deprecations`                                                                    | Session/API Key                           | Deprecated models among the ones the tenant routes to or can pick: `{ items, routed }` with a level per model. Empty when the catalogue is disabled or not loaded                                                                                 |
| GET                       | `/api/v1/me`                                                                                    | Session/API Key (tenant required)         | Identity probe for CLI/API clients: `{ tenantId, userId, authMethod, expiresAt }`; env `API_KEY` gets 401                                                                                                                                         |
| POST                      | `/api/v1/cli/authorize`                                                                         | Session only                              | Browser side of `mnfst login`: mints a PKCE-bound short-lived code                                                                                                                                                                                |
| POST/DELETE               | `/api/v1/cli/token`                                                                             | Public (code + verifier) / API Key        | Exchange the code for a `cli` PAT; DELETE revokes the calling PAT on logout                                                                                                                                                                       |
| POST                      | `/api/v1/mcp`                                                                                   | OAuth 2.1 bearer (`mcp:read`/`mcp:write`) | Remote MCP server (stateless Streamable HTTP); GET/DELETE answer 405 + `Allow: POST`                                                                                                                                                              |
| GET                       | `/.well-known/oauth-authorization-server`, `/.well-known/oauth-protected-resource[/api/v1/mcp]` | Public                                    | OAuth discovery for MCP clients (root aliases of Better Auth's `/api/auth/.well-known/…`)                                                                                                                                                         |

## Environment Variables

See `packages/backend/.env.example` for all variables. The Compose install only passes the variables `docker/docker-compose.yml` names: one documented in `docker/.env.example` or in the Docker README table must be listed there too (`scripts/compose-env.test.js` checks it in CI). List it without a value (`- NAME`), so an unset one never reaches the app as an empty string. Key ones:

- `BETTER_AUTH_SECRET` — **Required.** Secret for Better Auth session signing (min 32 chars). Generate with `openssl rand -hex 32`.
- `DATABASE_URL` — **Required** in every environment except `NODE_ENV=test` (which falls back to `postgresql://myuser:mypassword@localhost:5432/mydatabase`, matching the local Docker command). Dev and production both throw on boot if unset. Format: `postgresql://user:password@host:port/database`.
- `MANIFEST_ENCRYPTION_KEY` — Recommended. AES-256-GCM key (min 32 chars) for encrypting stored provider API keys and OAuth tokens. Defaults to `BETTER_AUTH_SECRET` if unset — set this independently so a session-cookie leak doesn't also expose provider credentials.
- `MANIFEST_ENCRYPTION_KEY_PREVIOUS` — Optional, rotation only. A secret that stored values may still be encrypted under. Decryption always tries `MANIFEST_ENCRYPTION_KEY`, then this, then `BETTER_AUTH_SECRET`, so old rows stay readable. While it is set, one replica rewrites every row found under an older secret onto the current one after boot (`database/secret-reencryption.service.ts`, advisory-locked, never blocks or fails boot); a normal boot without it never scans. Rotation: set the new `MANIFEST_ENCRYPTION_KEY` and `MANIFEST_ENCRYPTION_KEY_PREVIOUS=<old>`, deploy, wait for the log line `Nothing left under an older secret`, then remove `PREVIOUS`. Introducing a dedicated key on an install that used the `BETTER_AUTH_SECRET` fallback: set `MANIFEST_ENCRYPTION_KEY` (old rows keep decrypting via the session secret); to move them onto the new key, set `PREVIOUS` to the session secret's value for one deploy. Request recordings are not rewritten by this pass: they decrypt under the current key only, so a key change leaves older recordings unreadable.
- `PORT` — Server port. Default: `3001`
- `BIND_ADDRESS` — Bind address. Default: `127.0.0.1` (use `0.0.0.0` in Docker and on hosting platforms)
- `NODE_ENV` — `development` or `production`. Dev allows broad CORS (local dashboard + Wingman); production allows the hosted Wingman origin plus any `WINGMAN_CORS_ORIGINS` entries.
- `CORS_ORIGIN` — Allowed CORS origin (dev). Default: `http://localhost:3000`
- `WINGMAN_CORS_ORIGINS` — Production only. Extra browser origins allowed to call the gateway (comma-separated). The hosted Wingman (`https://wingman.manifest.build`) is always allowed.
- `BETTER_AUTH_URL` — Base URL for Better Auth. Default: `http://localhost:{PORT}`
- `FRONTEND_PORT` — Extra trusted origin port for Better Auth.
- `MCP_ENABLED` — Set `false` to run without the remote MCP server. MCP needs an HTTPS `BETTER_AUTH_URL` (loopback HTTP is fine in dev) because `@better-auth/mcp` validates its protected-resource URL as the plugin is built; a plain-HTTP LAN or tailnet origin turns MCP off **automatically**, so this variable is only for switching it off on an install that could otherwise serve it. See [Remote MCP server](#remote-mcp-server).
- `SIGNUPS_ENABLED` — `true`/`false`: whether new accounts may register. Unset, it follows the mode: open in cloud, **closed in self-hosted** (discussion #2715). Enforced by a Better Auth `user.create.before` hook (`auth/signup-policy.ts`), so email sign-up and first-time social login are refused alike (OAuth lands on `/login?error=SIGNUPS_DISABLED`); the first user is always allowed so the setup wizard still creates the admin. Not `emailAndPassword.disableSignUp`, which would also block the wizard's `signUpEmail()`. `GET /api/v1/setup/status` carries `signupsEnabled`; the login page hides its "Sign up" link and `/register` shows a closed notice. The same hook refuses, on Manifest Cloud only (cloud mode with email verification on), an address that can never receive the verification email: `example.com` / `.net` / `.org` and the `.example`, `.invalid`, `.test`, `.localhost` and `.local` names (`isUndeliverableEmail`, code `EMAIL_NOT_DELIVERABLE`). `main.ts` caps `/api/auth/sign-up` per IP at 5 per 15 minutes, and on Manifest Cloud at 10 per day, both counted per process.
- `API_KEY` — Secret for programmatic API access (X-API-Key header).
- `CLI_TOKEN_TTL_DAYS` — Sliding TTL in days for CLI-minted tokens (`mnfst login`); every authenticated request pushes the expiry out again. Default: `30`
- `CLI_TOKEN_ABSOLUTE_TTL_DAYS` — Hard ceiling in days from issuance for CLI-minted tokens; the sliding TTL never outlives it. Default: `90`
- `THROTTLE_TTL` — Rate limit window in ms. Default: `60000`
- `THROTTLE_LIMIT` — Max requests per window. Default: `100`
- `DB_POOL_MAX` — PostgreSQL connection pool size. Default: `10`. Dashboard reads hold at most 80% of it (`database/dashboard-capped-pool.ts`), so slow pages cannot starve `/v1`; a pool of `1` has nothing to reserve. A new GET route that scans `requests` or `agent_messages` needs `@UseInterceptors(DashboardReadInterceptor)`.
- `RUN_MIGRATIONS_ON_BOOT` — Whether the app runs pending migrations at startup. Default: `true`; set `false` for multi-replica deploys where only one instance should migrate.
- `SHUTDOWN_DRAIN_MS` — How long (ms) the server keeps accepting requests after SIGTERM in production, while `/api/v1/health` answers 503, so a load balancer can move traffic away. Default: `10000`; must stay below the platform's SIGKILL grace. The single-container templates (`docker/docker-compose.yml`, Coolify, Apple Containers) set `0`. After the drain the server closes, in-flight responses finish, `ShutdownService` waits for work passed to `trackPendingWork()` (request rows, recordings), then the process exits. Wrap any new write that outlives its response in `trackPendingWork()`.
- `MANIFEST_MIGRATION_FORCE` — Set `1` to let the tenant-scoping migrations (`1792500000000`, `1792600000000`) delete pre-tenant rows with a NULL `tenant_id` instead of aborting boot with instructions. One-off upgrade escape hatch; never set it permanently.
- `MODELPARAMS_API_URL` / `MODELPARAMS_API_DISABLED` — Live refresh of the modelparams provider-parameter catalog (`routing-core/provider-param-spec.service.ts`) from `https://modelparams.dev/api/v1/models.json`, fire-and-forget on boot. Override the URL, or set `DISABLED=true` to stay on the vendored `modelparams` package data (air-gapped installs).
- `MODEL_DEPRECATIONS_URL` / `MODEL_DEPRECATIONS_DISABLED`: the model deprecation catalogue (`model-deprecations/model-deprecation-catalog.service.ts`), one public JSON file read from `https://manifest.build/models/catalog.json` at boot (not awaited) and about once a day, with a plain GET that sends nothing about the install. Override the URL, or set `DISABLED=true` for no fetch at all (air-gapped installs): with no catalogue the dashboard shows no deprecation tag and no notification. Cloud and self-hosted alike. See [Model deprecation notes](#model-deprecation-notes).
- `MODEL_CATALOG_URL` / `MODEL_CATALOG_DISABLED` / `MODEL_CATALOG_PUBLIC_KEYS`: Manifest's model catalog (`model-catalog/`), read from `https://catalog.manifest.build/v1/catalog` at boot (not awaited) and revalidated every 5 minutes with `If-None-Match`. It sends `X-Manifest-Version` and `X-Manifest-Mode`, plus `X-Manifest-Instance` (the telemetry install id) only on self-hosted installs whose telemetry is on. `DISABLED=true` means no fetch at all, the bundled provider list and the built-in model lists only. `PUBLIC_KEYS` adds trusted signing keys (raw Ed25519, base64) for a mirror or a development catalog. See [Model catalog](#model-catalog).
- `MANIFEST_FRONTEND_DIR` / `MANIFEST_EMBEDDED` — Internal. Custom path to the built frontend (`common/utils/frontend-path.ts`), and a flag that skips the auto `bootstrap()` in `main.ts` when the backend is embedded by another process.
- `ANNOUNCE_APP_URL` / `DOCTOR_TUTORIAL_URL` — Inputs to the release-announcement React Email template only; the sending tool lives outside this repo. Not read by the server.
- `MIGRATION_DATABASE_URL` / `BACKFILL_DATABASE_URL` — Cloud-only direct (non-PgBouncer) database URLs used for migrations and backfills; unset on self-hosted (falls back to `DATABASE_URL`).
- `PROVIDER_TIMEOUT_MS` — Per-attempt timeout (ms) for upstream provider requests. Default: `180000`
- `STREAM_WARMUP_MS` — Timeout (ms) to wait for a streaming response to start before trying a fallback. A stream that sends a provider error before any output falls back too, and so does a Chat Completions stream that ends without output and either reports zero prompt tokens, or reports neither prompt tokens nor a finish reason (the rule of `empty-completion-qualifier.ts`; a `content_filter` finish always passes). One that only sent keep-alive comments or empty chunks by then is passed on. Default: `15000`
- `STREAM_IDLE_TIMEOUT_MS` — Max silence (ms) between upstream streaming events before the attempt is failed with HTTP 504. Default: `180000`
- `CODEX_SEMANTIC_OUTPUT_TIMEOUT_MS` — Timeout (ms) to wait for deliverable ChatGPT Codex text or tool output. Default: `60000`
- `BEDROCK_RUNTIME_CHAT_VIA_RESPONSES` — Serve Chat Completions requests with function tools and reasoning for Bedrock GPT cross-Region inference profiles, and GPT-6 Astra requests with function tools whatever the effort, through the Bedrock Runtime Responses API (Runtime Chat Completions rejects them). Only the exact value `false` turns it off; anything else (unset included) leaves it on. Default: on.
- `MANIFEST_CONCURRENCY_MAX` — Per-tenant concurrent in-flight request limit for each backend process. Accepts a plain positive integer; invalid values fall back to `10`.
- `MANIFEST_RATE_MAX_REQUESTS` / `MANIFEST_IP_RATE_MAX_REQUESTS` — Per-tenant (M201) and per-IP (M202) requests-per-minute caps on `/v1` proxy traffic for each backend process. Accept a plain positive integer; invalid values fall back to `200` / `500`.
- `EMAIL_PROVIDER` — Unified email provider: `resend` (recommended), `mailgun`, or `sendgrid`. Used for Better Auth transactional emails and threshold alerts.
- `EMAIL_API_KEY` — API key for the configured `EMAIL_PROVIDER`.
- `EMAIL_DOMAIN` — Sending domain (required for Mailgun).
- `EMAIL_FROM` — Sender address. Default: `noreply@manifest.build`
- `MAILGUN_API_KEY` / `MAILGUN_DOMAIN` / `NOTIFICATION_FROM_EMAIL` — Legacy Mailgun-only variables. Deprecated; use `EMAIL_*` instead. Still honored for backward compatibility.
- `GOOGLE_CLIENT_ID` / `GOOGLE_CLIENT_SECRET` — Google OAuth (optional)
- `GITHUB_CLIENT_ID` / `GITHUB_CLIENT_SECRET` — GitHub OAuth (optional)
- `DISCORD_CLIENT_ID` / `DISCORD_CLIENT_SECRET` — Discord OAuth (optional)
- `SEED_DATA` — Set `true` to seed demo data on startup. Dev/test only — ignored when `NODE_ENV=production` (use the first-run setup wizard instead).
- `MANIFEST_MODE` — `selfhosted` or `cloud` (default: `cloud`; auto-detected as `selfhosted` inside Docker via `/.dockerenv` or Podman via `/run/.containerenv`). Self-hosted mode allows custom-provider URLs with `http://` / private IPs. `local` is accepted as a legacy alias for `selfhosted`.
- `MANIFEST_TELEMETRY_DISABLED` — Set `1` to opt out of anonymous telemetry (self-hosted only).
- `MANIFEST_UPDATE_CHECK_DISABLED` — Set `1` to stop the self-hosted dashboard's daily "new version available" check against GitHub Releases (`GET /api/v1/version`, `version/` module). Separate from the telemetry opt-out: air-gapped installs want no outbound calls at all. Never runs in cloud mode.
- `CRM_METRICS_SECRET` — Cloud only. Shared secret for `GET /api/v1/internal/crm-metrics*` (healed-user cohort; the response carries counts only, no provider breakdown — that join cost 1.1s against the route's 1.5s `statement_timeout` at a wide window), sent in the `x-internal-secret` header. Empty by default and anything under 32 chars counts as unset, because this is the only route that exports user email addresses across tenants. Self-hosted installs never register the module and migration `1802200000000` skips its index there, so the feature leaves no trace on their schema or routes.
- `TELEMETRY_ENDPOINT` — Where self-hosted installs POST the anonymous usage report. Default: `https://telemetry.manifest.build/v1/report`. See [Telemetry](#anonymous-usage-telemetry-self-hosted).
- `DISCOVERY_ENDPOINT` — Optional override for the discovery submission endpoint. Default: `https://blue.manifest.build/v1/self-hosted/discovery`.
- `SENTRY_DSN` / `SENTRY_ENVIRONMENT` / `SENTRY_RELEASE` — Opt-in Sentry error monitoring. Unset `SENTRY_DSN` disables Sentry entirely; `SENTRY_ENVIRONMENT` defaults to `NODE_ENV`. See [Error Monitoring](#error-monitoring-sentry-opt-in).
- `WINGMAN_PORT` — Dev-only. Port a locally-running Wingman build listens on, allowed through CSP `frame-src` and CORS alongside the hosted Wingman origin. Default: backend `PORT` + 1.
- `AUTH_DB_POOL_MAX` — Connection pool size for Better Auth's own `pg.Pool`, separate from `DB_POOL_MAX`. Default: `5`.
- `OLLAMA_HOST` — Ollama endpoint for the built-in tile. Defaults to `http://localhost:11434` outside Docker and `http://host.docker.internal:11434` inside the bundled `docker/docker-compose.yml`.
- The Phoenix healer URL is **not** configurable. It is the `AUTOFIX_URL` constant in `routing/autofix/autofix-healing-config.ts`; production (cloud and self-hosted alike) always heals against it, dev/test always uses the in-process mock. To switch Autofix off, use `AUTOFIX_GLOBAL_ENABLED=false`. See [Autofix](#autofix-self-healing-via-phoenix).
- `AUTOFIX_HEALING_API_KEY` — Sent as `x-api-key` on every call to Phoenix. Required for a cloud/production Phoenix that enforces a static key; omit it for a keyless dev/test Phoenix. **Self-hosted installs need no key**: with no key set, Manifest announces its anonymous install id instead (see [Autofix](#autofix-self-healing-via-phoenix)).
- `AUTOFIX_GLOBAL_ENABLED` — Set `false` to disable Autofix for all agents (default on). Companions: `AUTOFIX_TIMEOUT_MS` (per heal call, default `10000`), `AUTOFIX_REPAIRABLE_STATUSES` (default `400,404,422`).
- `AUTOFIX_REPORT_ALL_4XX` — Set `true` to stream an agent's request-side 4xx (4xx except 401/402/403/429) to Phoenix's `POST /api/heal/observe` as evidence, carrying the full request body. Serves no fix and creates no heal attempt; it only lets Phoenix see the body that failed. Wider than the heal path in scope (not limited to `AUTOFIX_REPAIRABLE_STATUSES`) but **gated to agents with Autofix on** — `AutofixService.isActiveFor()`, the same per-agent flag that healing checks. Turning Autofix on is what consents to sending failing requests to the healing service; the check fails closed. Off by default: a second, deployment-level switch on top. Manifest persists nothing; the body is secret-scrubbed, capped at 256 KB, batched, and dropped under backpressure. Skipped when Autofix already reported the same failure via `/api/heal`. See `routing/autofix/observation-reporter.ts`.
- `REQUEST_RECORDING_STORAGE` / `REQUEST_RECORDING_FILESYSTEM_PATH` / `REQUEST_RECORDING_S3_*` / `REQUEST_RECORDING_RETENTION_DAYS` — Provider Attempt body recording storage + retention. See [Request Recording](#request-recording-provider-attempt-bodies).
- `CREDITS_BASE_URL` / `CREDITS_MASTER_KEY` / `CREDITS_AUTO_PROVISION_ALLOWLIST` / `CREDITS_GEMINI_FREE_MAX_BUDGET` — Managed free providers (e.g. Gemini Free) via the credits gateway (default base URL `https://credits.manifest.build`; free-provider budget default `10`).
- `STRIPE_SECRET_KEY` / `STRIPE_WEBHOOK_SECRET` / `STRIPE_PRO_PRICE_ID` — Billing (cloud only). See `packages/backend/src/billing/`. The Stripe account belongs to Buddyweb since 2026-11-30. The Pro price is tax-exclusive: Checkout runs with Stripe Tax on, collects the billing address and lets a business enter its VAT number (`billing/checkout-session-params.ts`, passed as the plugin's `getCheckoutSessionParams`), and the dashboard shows "+ tax" next to every price. The webhook endpoint is `${BETTER_AUTH_URL}/api/auth/stripe/webhook`; the plugin acts on `checkout.session.completed` and `customer.subscription.created` / `.updated` / `.deleted`. Subscribers moved from the former account (MNFST, Inc.) without doing anything: Stripe copied their customers and cards to the Buddyweb account under the same `cus_…` ids, migration `1803300000000-DetachFormerStripeAccount` (cloud only) kept `user.stripeCustomerId` for users with a paid subscription, cleared it for everyone else, and turned the old paid rows into `legacy_grace` (`LEGACY_GRACE_STATUS`), which keeps the tenant on Pro until `periodEnd`. `npm run billing:transfer-subscriptions -- <export.csv>` (`billing/subscription-transfer.ts`, dry run unless `--apply --account=acct_…`) then created each subscription on the Buddyweb account: same customer, the Pro price (it refuses to run if that price differs from what the subscriber paid), no automatic tax, and `trial_end` on the old renewal date so the first charge falls on the same day. better-auth's webhook records them by `stripeCustomerId`, `PlanService` prefers them over the `legacy_grace` rows, and the `manifest_account_transfer` metadata key suppresses the "subscription confirmed" email.
- `PLAN_LIMIT_FREE_REQUESTS` / `PLAN_LIMIT_PRO_REQUESTS` / `PLAN_REQUEST_QUOTA_RESET_AT` — Per-plan request quotas enforced by `plan.service.ts`. The Cloud Free plan ended on 2026-11-02: `free` is the plan id of a tenant without a subscription, its default allowance is `0` (`FREE_PLAN_REQUESTS_PER_MONTH` in `packages/shared/src/plan-limits.ts`), so every `/v1` request from it is refused with M204 "Subscription required" before any provider is contacted. A Playground run is refused the same way (`playground/playground-plan-gate.ts`): it is a routed request, and it reaches whatever provider URL the account registered. A positive `PLAN_LIMIT_FREE_REQUESTS` or a per-tenant `tenants.limit_overrides.requestsPerMonth` still grants an allowance (case-by-case extensions).

## Domain Terminology

Manifest terminology is directional:

- A **Manifest Request** is one logical request from an agent to Manifest and lives in `requests`.
- A **Provider Attempt** is one request from Manifest to an AI provider and lives in `agent_messages`.
- A **Tenant** is a user's data boundary. It is created from `user.id` on first agent creation.
- An **Agent** is an AI agent owned by a tenant. It has a unique OTLP ingest key. The dashboard labels agents **Keys** (UI copy only — code, DB, and API keep "agent"). "Harness" is the former dashboard name.

[`docs/glossary.md`](docs/glossary.md) is the canonical contract for statuses, ordering, recovery, database mapping, and counting rules. Do not duplicate those definitions in agent guides.

### Legacy message/attempt projection contract

Any backend endpoint that returns provider-attempt fields rendered by the frontend `MessageTable` / `ModelCell` component **must** project its SELECT through `selectMessageRowColumns()` in `packages/backend/src/analytics/services/query-helpers.ts`. The helper assumes the `agent_messages` alias `at` and is the single source of truth for the columns the shared badge/provider/auth rendering reads (including `specificity_category`, `routing_tier`, `routing_reason`, `auth_type`, `fallback_from_model`). Request-level fields still come from `requests`; do not copy attempt fields onto requests to satisfy this legacy UI contract.

- Adding a new column the UI needs → edit the helper once, never duplicate the projection across query services.
- Endpoint-specific fields that don't belong to the shared `MessageRow` contract (e.g. `description`, `service_type`, `cache_read_tokens`, `duration_ms` for the full Messages log) stay as explicit `.addSelect` chained after the helper call.
- Current call sites: `getMessages()` in `messages-query.service.ts` (Overview "Recent Messages" and Messages log), and `provider-analytics.controller.ts` (provider-scoped message list).
- A `query-helpers.spec.ts` test pins the required alias set — it fails loudly if anyone drops a field from the helper. Don't bypass it by hand-rolling a new SELECT chain.

This rule exists because the Overview and Messages pages previously drifted and the Recent Messages badge read `STANDARD` instead of the specificity category (`CODING` etc.) — the frontend already shares the rendering code, so the divergence was purely backend projection drift.

## Tags on keys

A key carries free `name: value` tags (`agents.tags`, jsonb), set only by whoever manages the key (dashboard, `mnfst agent create/update --tag`, MCP `manifest_agent_*`, `POST /api/v1/agent-tags/bulk`). Every Manifest Request and Provider Attempt copies its key's tags at ingress (`requests.tags`, `agent_messages.tags`); changing a key's tags never rewrites past requests. Rules live in `packages/shared/src/tags.ts`.

- **Change tags with the delta form.** `PATCH /api/v1/agents/:agentName` takes `tags` (replaces the whole map) or `set_tags` / `unset_tags` (add or change pairs, remove names; set first, then unset), not both. The delta is applied on the key row locked `FOR UPDATE`, so two writers that each add a tag both keep theirs; a read-then-replace loses one. The CLI and the MCP `manifest_agent_update` tool send the delta form; the answer carries `tags` and `tags_changed`.
- **`tenant_tags` remembers a pair while something uses it**: a live, non-Playground key carries it, a request carried it (its history stays reachable), or a tag limit targets it. When a write drops a pair (key update, bulk, key delete, tag limit delete), `TenantTagsService.forgetUnusedAfterWrite()` forgets it once the write has committed if none of the three holds, so a typo fixed seconds later leaves no trace in the tag list, the filters or the suggestions. Creating a tag limit remembers its pair, so its tag page (where the limit is edited) answers even before any key carries it.
- **One spelling per value.** Values are normalized (`normalizeTagValue`: Unicode NFC, every space character folded to a plain space, trimmed) wherever they are stored or compared, and a value with an invisible character (Unicode `Cf` except the zero-width non-joiner U+200C, which Persian and Indic spelling need; the Hangul fillers; U+2028, U+2029) or a value of `.` or `..` is refused.

- **There is no request header and no restriction list, on purpose.** A request cannot add or change tags: the API key alone decides which tags, and so which tag budgets (limits with `target_type = 'tag'`), its traffic counts against. Do not reintroduce an `x-manifest-*` tag header or per-key "allowed values".
- **The key's platform is not a tag.** `agents.agent_platform` ("Platform" in the UI) is its own field. Analytics filter it with `platform=<id>` (repeatable) and group with `group_by=platform`, through the same plumbing as tags: the query parser moves `platform` into `tag_filters` under `PLATFORM_FILTER_KEY` (`@platform`, a key no tag name can take), and `query-helpers.ts` turns it into an `agent_id IN (…)` predicate. Both read the key's _current_ platform.
- **Limits**: `MAX_TAGS_PER_KEY` (100) is a technical ceiling, not a product limit. A filter holds at most `MAX_TAG_FILTERS` (20) names and `MAX_TAG_FILTER_VALUES` (20) values per name; values of one name combine with OR, names with AND (`tag.project=a&tag.project=b&tag.team=x`).

## Columns of the Keys list and the Requests log

The Models page has a list view too (`models`): its own columns (model, provider, connection, payment, price, usage, keys, context, features, action; `connection` ("Connection name") names the connections that serve the line; `usage` is what the account spent on the line over 30 days, `keys` ("Used by") is how many keys use the line, counted by `keysUsing()` from `GET /api/v1/models/usages` read once for the list, and `action` is headed "Status"), arranged the same way, with no tag or platform column. A heading the list sorts on (model, price, usage, context) also offers "Sort ascending" and "Sort descending" (`?sort=price`, `?sort=-price`; `sortRows()` in `services/store-rows.ts`): a line with nothing to compare comes last, and by usage dollars come before tokens. A connection named in the address (`?connection=<id>`) and a provider ticked in Providers both say who serves a line, so the page keeps the lines of either one (`filterLines()`, in the dashboard only: `filterModelOffers()` and the API still combine them with AND). The filters open with **Providers**: the providers the account is connected to come first, marked "Connected" (`connectedFirst()` in `services/store-view.ts`). On the Models page, where every provider is connected, the group is headed **My providers** and a provider only says "2 connections" when it has several. There is no separate list of the account's connections and no "Made by" filter. Ticking a connected provider shows a card per connection above the list (`ConnectionBand`), which names every fact it shows; its cross takes off the filter that brought it. Above the list, `ActiveFilters` (`components/store/StoreFilters.tsx`) repeats everything that narrows it as chips with a cross: one per filter value. On the Models page, "N more in the model catalog" opens the catalog with the same filters when they match lines that are not on. A feature of a model always comes with its icon (`components/store/FeatureIcon.tsx`). **A model and a provider each have their logo**: in front of a model's name, where the provider has its own column or line, the logo is the model's (`modelIcon()` in `components/ProviderIcon.tsx`: the Claude star, the Gemini star, Qwen), else its maker's; next to a provider's name it is the provider's (`providerIcon()`: the A of Anthropic, Google, AWS Bedrock). `ProviderLogo` takes `model` for the first case. Where a line names the model alone (Routing, Requests, Overview, Playground), the logo in front of it stays the provider's, since it is the only thing that says who serves it. A custom provider keeps `customProviderLogo()`. A maker the dashboard has no drawing for takes its logo from the files copied out of [`mnfst/awesome-ai-brand-logos`](https://github.com/mnfst/awesome-ai-brand-logos) (`makerLogo()` in `components/MakerLogo.tsx`, files in `public/icons/makers/`, table in `services/maker-logos.gen.ts`), matched on its whole name; one that has none there keeps the first letter of its name. `npm run logos:refresh --workspace=packages/frontend -- <checkout of that repository>` copies them again: never link to its CDN (see [CSP](#content-security-policy-csp)).

The Keys list (table view) and the global Requests log show **one column per tag name** (`tag:<name>`), plus one for the key's platform (`platform`) when a key has one. A tag name gets its column by itself, also in a list the account already arranged; a column goes only when the account hides it. The account can also move a column and rename a heading. **In the dashboard, a list is arranged from its headings, as in Twenty**: a click on a heading opens a menu (Move left, Move right, Hide), and the last heading is a "+" that lists the hidden columns, with a search box, and brings the picked one back as the last column. There is no Columns button, no rename and no reset in the dashboard: an agent (MCP) or the CLI does those, and everything else too.

- **No cap on the number of columns.** A wide table scrolls sideways. Do not add a threshold ("at least N keys", "the N most used names") that decides which tag names deserve a column.
- **The rules live once, in `packages/shared/src/list-views.ts`**: the built-in columns of each list (`LIST_VIEW_DEFINITIONS`: order, headings, `locked`, `tagsAfter`), `resolveListView()` (what the list shows and hides), `matchColumnRef()` and `applyListViewAction()`. The backend, the dashboard, the CLI and the MCP tools all use them; never redo them per surface.
- **What is saved is an arrangement, not a list of visible columns**: one row per tenant and list in `list_views`, with `columns` (the order and the renamed headings, `{ id, label? }`) and `hidden` (the ids the account hid). The view is worked out from it and the tag names in use, which is how a new tag name shows up in an arranged list. No row means nobody arranged the list. A column that is in neither is new: a tag or platform column goes after the last tag or platform column, a built-in one after the built-in column before it. A tag or platform column the account arranged stays in `columns` while no key carries the tag: it is not shown, and it comes back at its place and under its heading when the tag does.
- **There is no column for all the tags at once.** Every tag has its own column, so a Tags column would repeat them; a tag whose column is hidden is not shown in the list. `key` and `status` are locked and cannot be hidden.
- **Tag names in use**: the Keys list takes the names its live, non-Playground keys carry; the Requests log adds the names `tenant_tags` remembers, since past requests still carry them.
- **API** (`list-views/`): `GET /api/v1/list-views/:list` answers `{ list, customized, columns, hidden, saved }` (`columns` and `hidden` resolved, each `{ id, label }`; `saved` is the raw arrangement or null). `PATCH` takes one action: `{ action: hide | show | rename | move, column, label?, before?, after?, position?: first | last }`. `column`, `before` and `after` accept a column id, a tag name or a heading, the renamed one included (`matchColumnRef`); an unknown one is a 400 whose message lists the columns, and one several columns answer to is a 400 that names them. `DELETE` resets. A change and a reset run in a transaction under an advisory lock per tenant and list, so two writers never lose each other's change. There is no "replace the whole view" route on purpose: a client would write a view worked out from stale tags.
- **CLI**: `mnfst view show|hide|unhide|rename|move|reset <keys|requests|models> …` (`packages/cli/src/commands/view.ts`). **MCP**: `manifest_list_view_get` (read) and `manifest_list_view_update` (`mcp:write`; actions `hide`, `show`, `rename`, `move`, `reset`) in `mcp/tools/list-views.tools.ts`. This is how an agent removes or brings back a column when asked.
- **Renaming a column changes its heading, never the tag.** Tags are renamed on keys, and past requests keep the name they carried. Hiding a column leaves the tag on the keys.
- **Filters**: every tag or platform column shows one `MultiSelect` with its values (`ColumnFilters` in `components/ListViewControls.tsx`), written to the URL as `tag.<name>=<value>` like everywhere else. The Keys list loads every key, so it filters in the browser (`keyMatchesFilters`); the Requests log sends the filters to the API, and its Tags filter lists only the names whose column is hidden.
- **A key's own Requests tab keeps fixed columns.** The arranged view belongs to the global log.
- **The dashboard applies a change at once and sends it as one action**, the same the CLI sends, one request at a time and in order (`createListView()` in `services/list-view.ts`); bringing a column back sends `show`, then `move` to the last position. A list is read-only until its saved view has loaded (`ListView.editable`): while it loads, and after a failed load, the headings are plain text and the "+" is empty. It reads the view again when the page comes back to the front, so a change an agent made shows without a reload.
- **The Keys table stays mounted while the key list refreshes** (every ping): the skeleton is for the first load only, or an open menu or filter would close every time.
- **The selection of the Keys list only holds keys the list shows.** A key a filter hides drops out of it, so the count and the bulk tag actions cover exactly the rows on screen. A column filter stops at the caps of a tag filter (`valueDisabled`), and an invalid filter in the URL replaces the keys with `TagFilterProblem`.
- **Frontend**: `ColumnHeader` (the heading and its menu), `AddColumnHeader` (the "+") and `ColumnFilters` render the view; their menus are fixed to the viewport and close when a scroll moves their heading. `services/list-view-model.ts` holds what only the dashboard needs (filters, cells). `MessageTable` takes `tag:<name>` and `platform` column ids, an optional `headerCell` and an optional `trailingHeader` (the last heading, above the row chevrons).

## Layout of the Overview pages

Three pages have a layout: `overview`, the global Overview, `key_overview`, the Overview of a key (blocks `stats`, `chart`, `recent_requests`, `model_usage`; one layout for every key of the account, not one per key), and `model_overview`, the Usage tab of a model (blocks `stats`, `chart`, `keys`; one layout for every model). The global Overview is a page whose blocks the account arranges: the reliability figures (`stats`), the usage chart (`chart`), Recent Requests (`recent_requests`), Model usage (`model_usage`), Provider connections (`providers`) and Keys (`keys`). The model follows Twenty's page layouts, kept to what the Overview needs.

- **A page is a grid of 12 columns, and a layout is an order and a width per block.** Blocks flow in reading order, each as wide as its `span`, and wrap to the next line when the line is full; a block is as tall as its content. There are no rows, heights or free coordinates to save, so two blocks can never overlap. Every block has a narrowest width (`minSpan`).
- **The rules live once, in `packages/shared/src/page-layouts.ts`**: the blocks of each page (`PAGE_LAYOUT_DEFINITIONS`), `resolvePageLayout()` (what the page shows and hides), `parsePageLayout()` (a whole layout, checked), `matchPageBlockRef()` and `applyPageLayoutAction()`. The backend, the dashboard, the CLI and the MCP tools all use them.
- **What is saved**: one row per tenant and page in `page_layouts`, with `blocks` (every block in order with its width, hidden ones included, so a hidden block keeps its place and its width) and `hidden` (ids). No row means nobody arranged the page. A block the page gains later goes after the block that precedes it by default.
- **For the whole account**, like the columns of the lists: there is no layout per person.
- **In the dashboard the page is arranged in a mode, "Layout customization"**, opened from the gear of the page header (`PageOptionsMenu`: a quiet icon whose menu holds "Edit layout"). There is no "Edit layout" button on the page itself, on purpose: the mode is rare, so it stays one click deeper, as in Twenty. **The gear only shows beside a dashboard**: an account without a key or a provider, and a key without a provider or without a request yet, see no layout option. Layout is a setting for people who want to go further; it must never add a question, a step or a control to the default onboarding. The mode shows a bar (Reset layout, Cancel, Save) and a toolbar on each block (move earlier or later, narrower or wider, hide); a block is dragged by its name onto another block to take its place, and resized by pulling its right edge. Every change goes to a draft: Save sends the whole draft in one `PUT`, Cancel drops it, and Save is off until the draft differs from the saved layout. A hidden block is brought back from the bar, as the last block. While the mode is on, the content of the blocks does not react (`inert`). Unlike the columns of a list, nothing is saved before Save.
- **API** (`page-layouts/`): `GET /api/v1/page-layouts/:page` answers `{ page, customized, columns: 12, blocks, hidden, saved }` (`blocks` and `hidden` each `{ id, label, span }`). `PUT` replaces the whole layout (`{ blocks: [{ id, span }], hidden: [id] }`). `PATCH` takes one action: `{ action: hide | show | move | resize, block, span?, before?, after?, position?: first | last }`; `block`, `before` and `after` accept a block id or its name. `DELETE` resets. Every write runs in a transaction under an advisory lock per tenant and page.
- **CLI**: `mnfst layout show|hide|unhide|move|resize|reset <overview|key_overview|model_overview> …` (`packages/cli/src/commands/layout.ts`). **MCP**: `manifest_page_layout_get` (read) and `manifest_page_layout_update` (`mcp:write`; actions `hide`, `show`, `move`, `resize`, `reset`) in `mcp/tools/page-layouts.tools.ts`.
- **Frontend**: `createPageLayout()` in `services/page-layout.ts` holds the saved layout and the draft; it reads the layout again when the page comes back to the front, unless a draft is open. `components/PageLayoutControls.tsx` has `PageOptionsMenu`, `LayoutBar` and `PageGrid`, which renders the blocks a page hands it by id. Moving and resizing follow the pointer (pointer events, no HTML drag and drop). A block that only changes width keeps its content mounted. Under 768px every block takes the full width, in the order of the layout.
- **To give another page a layout**: add it to `PAGE_LAYOUT_IDS` and `PAGE_LAYOUT_DEFINITIONS`, and render its blocks through `PageGrid`. There is no way yet to create a new block (a chart with its own measure): the layout arranges the blocks a page already has.

## Manifest's own errors (`M###`)

Every failure Manifest itself produces — as opposed to one a provider returned — carries a documented code from `MANIFEST_ERRORS` in `packages/backend/src/common/errors/error-codes.ts`, published at `https://manifest.build/docs/errors/<code>`.

**Raise them with `ManifestError`** (`common/errors/manifest-error.ts`), never a bare `HttpException`. The type is what lets `proxy.controller.ts` tell "Manifest refused this request" from "the provider returned a 4xx". Before it existed, a malformed body (M300) and a Manifest bug (M500) were both recorded as _provider_ errors and counted against `provider_error_rate`.

**Every code is recorded on a Manifest Request**, with four exceptions. `M001`, `M002`, `M003`, and `M005` are raised by `AgentKeyAuthGuard` before a key resolves to a tenant, so there is no agent to attribute a row to — they're listed in `UNRECORDABLE_MANIFEST_CODES` and write nothing. (`M004`, an expired key, _does_ resolve an agent, so the guard stashes it on `request.manifestErrorContext` and `ProxyExceptionFilter` records it.) `__tests__/manifest-error.spec.ts` fails if a new code is neither mapped in `MANIFEST_CODE_TO_REASON` nor declared unrecordable.

**`ProxyMessageRecorder.recordManifestBlockedRequest()` is the only writer of Manifest-authored rejected requests.** It creates one `requests` row, stamps `requests.error_code` plus the _rendered_ message (the `[🦚 Manifest M100] No anthropic API key yet. Add one here: …` text the caller saw — not a generic stand-in), and creates zero `agent_messages` rows because no provider was contacted. Do not route these through `recordSuccessMessage` or manufacture a `provider='manifest'` attempt.

`M500` is the deliberate exception to "store what the caller saw": the caller gets the friendly "Something broke on our end", while the row stores the raw internal error message. The dashboard is where you go to find out what actually broke, so don't "fix" it to match.

**The Requests log hides no origin.** The legacy `getMessages()` API method applies an origin filter only when the caller passes `?origin=`. It previously hid `config` requests by default while the Overview showed them — so a user who saw a "Failed: Setup" request and clicked through found nothing, with no filter anywhere to bring it back. `messages-manifest-errors.e2e-spec.ts` pins the fix.

### The `request` error origin

`ERROR_ORIGINS` (in `packages/shared/src/error-taxonomy.ts`) has six values. `request` means the caller sent a body Manifest could not route — not the operator's setup (`config`), not a limit they set (`policy`), and not a Manifest bug (`internal`).

`request` is a member of `MANIFEST_ERROR_ORIGINS`. Do not confuse the error-origin value with the `requests` table: it classifies who caused an error. That membership is load-bearing because it keeps caller-caused failures out of provider reliability metrics and inside the `origin=manifest` filter shorthand. Any new origin that is not a provider round-trip belongs there too.

### Fallback exhaustion is a provider error, not a Manifest code

When the primary and every fallback fail, the response **says what the provider said**: the message leads with the primary provider's own sentence followed by a one-line summary of every attempt, `source` is always `provider`, and `code` holds only the provider's own code. Exhaustion is a routing outcome, carried by `fallback_exhausted: true` in the body and the `X-Manifest-Fallback-Exhausted` header — it is **not** an error class and gets no `M###` code. Each `attempted_fallbacks[]` entry carries its sanitized `message`, `code`, and `auth_type`, plus a request-scoped `autofix` summary (`{ applied, original_status, retry_status }`) on the primary and on any hop where Phoenix was consulted. The provider-error parsers also understand FastAPI-style `{detail}` bodies (how ChatGPT Codex rejects an unsupported model) and bare `{"error": "…"}` strings, so those no longer collapse to a generic "Bad request to upstream provider".

## Request Recording (Provider Attempt bodies)

Opt-in, **per-key** recording of Provider Attempt request/response bodies, browsable from the Requests log.

- **Toggle**: `GET/PATCH /api/v1/routing/:agentName/recording` (in `tier.controller.ts`); UI in `pages/SettingsRecordingSection.tsx`. **Default ON for newly created keys only** — enabling the feature never changed existing keys' settings. Setting changes apply immediately across replicas.
- **Storage selection** (`REQUEST_RECORDING_STORAGE=auto|s3|filesystem|disabled`, default `auto`): complete S3 credentials win; otherwise self-hosted falls back to the filesystem path (`REQUEST_RECORDING_FILESYSTEM_PATH`, default `/data/request-recordings`). Managed Cloud never silently falls back to ephemeral local disk. S3 config: `REQUEST_RECORDING_S3_BUCKET/ENDPOINT/REGION/ACCESS_KEY_ID/SECRET_ACCESS_KEY/FORCE_PATH_STYLE`.
- **Encryption at rest**: `MANIFEST_ENCRYPTION_KEY` protects stored provider API keys, OAuth tokens and request recordings, not the rest of the database. Recordings use the **current** key only: the `MANIFEST_ENCRYPTION_KEY_PREVIOUS` re-encryption pass does **not** rewrite them, so after a key change older recordings stay unreadable (on self-hosted, a configured `REQUEST_RECORDING_RETENTION_DAYS` eventually deletes them). Pre-encryption gzip-only recordings stay readable.
- **Retention**: Manifest Cloud **never deletes recordings** — no plan, trial or subscription status has a retention window, and `REQUEST_RECORDING_RETENTION_DAYS` is ignored there (a boot warning says so). Do not add one back: the recordings are kept on purpose. Self-hosted installs keep them forever too, unless the operator sets `REQUEST_RECORDING_RETENTION_DAYS`; then the nightly cron in `database/request-recording-retention.service.ts` deletes older ones.
- **Privacy**: inline base64 images are stripped from recordings (and from Phoenix observation payloads).
- **Code**: `common/services/request-recording-storage.service.ts` (storage backends), `common/utils/request-recording-codec.ts` (gzip + encryption codec), `routing/proxy/attempt-recording.service.ts` + `attempt-recording-capture.ts` (capture in the proxy path).
- **Deploy templates** provision durable recording storage (see README deploy table). Volume-backed templates are single-instance; use S3-compatible storage before scaling horizontally.

**Checkboxes and radio buttons are drawn by the theme** (`input[type='checkbox']`, `input[type='radio']` in `styles/theme.css`): 14px, the border of the other fields, the green of the switches once ticked (`--check-color`, which a destructive confirmation sets to red). Never restyle one per page and never use `accent-color`.

## Content Security Policy (CSP)

Helmet enforces a strict CSP in `main.ts`. The policy only allows `'self'` origins — **no external CDNs are permitted**.

**Rule: Never load external resources from CDNs.** All assets (fonts, icons, stylesheets) must be self-hosted under `packages/frontend/public/`. This keeps the CSP strict and avoids third-party dependencies at runtime.

Current self-hosted assets:

- **Boxicons Duotone** — `public/fonts/boxicons/` (CSS + `.woff2` font file)
- **DM Sans**, **Bricolage Grotesque**, **JetBrains Mono** — individual `.woff2` files in `public/fonts/`

To add a new font or icon library:

1. Download the CSS and font files into `packages/frontend/public/`
2. Rewrite any CDN URLs inside the CSS to use relative paths (`./filename.woff`)
3. Reference the local CSS in `index.html` (e.g. `<link href="/fonts/..." />`)
4. Do **not** add external domains to the CSP directives

## Anonymous Usage Telemetry (self-hosted)

Self-hosted installs (Docker / `node dist/main.js` with `NODE_ENV=production`)
send one aggregate usage report per 24h to `TELEMETRY_ENDPOINT` (default
`https://telemetry.manifest.build/v1/report`). The module lives at
`packages/backend/src/telemetry/`.

**Payload fields (v1) — keep this list minimal**:

- `schema_version`, `install_id` (random UUIDv4, persisted once in
  `install_metadata`), `manifest_version`
- Last 24h aggregates from `agent_messages` (payload field names remain legacy for protocol compatibility): `messages_total`,
  `messages_by_provider` (bucketed via `PROVIDER_BY_ID_OR_ALIAS`, else
  the id of a provider Manifest's model catalog lists; other values collapse to
  `"custom"`, NULL to `"unknown"`), `messages_by_tier`
  (`simple` / `standard` / `complex` / `reasoning`, NULL → `"unknown"`),
  `messages_by_auth_type` (`api_key` / `subscription`), `tokens_input_total`,
  `tokens_output_total`, `cost_usd_total`, `cost_usd_by_provider` (rounded to
  cents)
- Configuration: `agents_total`, `agents_by_platform`
- Management surfaces (all read from existing tables at send time — there is
  deliberately no per-call counter and no new table): `cli_keys_total` /
  `cli_keys_active_7d` (rows of `api_keys` named `cli`, i.e. `mnfst login`
  PATs, active = `last_used_at` within 7 days); `mcp_clients_total`,
  `mcp_consents_total`, `mcp_tokens_issued_24h`, `mcp_clients_active_24h`
  (from the Better Auth OAuth tables `oauthClient` / `oauthConsent` /
  `oauthAccessToken`; access tokens live 15 min, so tokens-per-24h is the MCP
  activity proxy), `mcp_clients_by_name` (declared client name whitelisted to
  known MCP hosts, else `"other"`, NULL → `"unknown"`). Missing OAuth tables
  degrade to zeros, never a failed report. The CLI itself reports from the
  user's machine (`packages/cli/src/telemetry.ts`), **not per command**: each
  command appends one anonymous event to a local spool
  (`~/.config/manifest/telemetry-spool.jsonl`, mode 0600, capped at 500) and the
  spool ships as one envelope per install per day to `/v1/cli-report` on the
  telemetry host (the very first command flushes immediately; a failed send is
  retried at most hourly). The envelope carries `schema_version`, `anon_id`,
  `cli_version`, `os`, `target` (`cloud` | `self-hosted` — the class of Manifest
  the install points at, never the URL) and an `events[]` array of
  `{command, ok, duration_ms, agent_runtime?, at}`. Same
  `MANIFEST_TELEMETRY_DISABLED=1` opt-out.
- Runtime: `platform` (`process.platform`), `arch` (`process.arch`)
- Depth fields, built by `DepthAggregatesService` and sent as one group (all
  or none: if a query fails the group is left out, never filled with zeros):
  `deployment` (hosting platform read from the markers it sets, a name from
  `DEPLOYMENTS` in `deployment.ts`: `railway`, `kubernetes`, `docker`, `bare`…;
  never a marker's value), `users_total` / `users_active_24h` (accounts, and
  accounts whose agents routed a request in the window), `latency_ms_p50` /
  `latency_ms_p95` (successful requests; `null` when there were none),
  `requests_by_outcome` (`success` / `fallback` / `healed` / `failed` /
  `pending` / `cancelled`, in Peacock's classification order),
  `errors_by_origin` (whitelisted to `ERROR_ORIGINS`; NULL → `"unknown"`,
  anything else → `"other"`), `features_in_use`
  (counts from config tables: fallback routes, header tiers, specificity and
  complexity routing, Autofix, recording, spend alerts and limits, custom
  providers, provider and subscription connections, email provider).
  Peacock tells a report that carries the group by `deployment`.

User-facing spec: https://manifest.build/docs/self-hosted/#telemetry

**Explicitly never sent**: tenant/user IDs, emails, API keys, prompts,
message contents, model names, custom provider URLs, OAuth client IDs,
raw IPs.

**The discovery survey is separate from the report.** The list above is what
the telemetry payload never carries. The one-time self-hosted discovery form
(`discovery/`) is a different, optional submission that holds what a person
typed in, an email included when they give one. When telemetry is on, it also
carries the report's `install_id`, so Peacock can read the answers next to that
install's usage. With telemetry off it goes out without the id. The form says
so above its fields.

**Opt-out**: `MANIFEST_TELEMETRY_DISABLED=1`. Also auto-disabled when
`NODE_ENV !== 'production'` so dev instances never report.

**Cadence**: an install that has never reported sends its first report one
minute after boot (a one-off timer in `TelemetryService`, armed again on
each boot until a report goes through), so short-lived installs are still
counted. The cron stands down while that timer is pending. After that, `@Cron(CronExpression.EVERY_HOUR)`
fires once an hour but short-circuits unless the last send was ≥23.5h ago.
Half an hour short of a day on purpose: a 24h check skipped the next day's
same-hour tick whenever it fired a few ms early, so the send slipped an hour
a day. Hourly tick + timestamp check beats a daily cron because it survives
restarts without missing windows. `install_metadata.first_send_at` is a
legacy column: it is no longer written or read.

**Extending the payload**: add optional fields and keep `schema_version: 1`
(a receiver feature-detects on presence). The ingest (peacock-backend)
rejects unknown fields and any other `schema_version` with 400, so the field
must be accepted there, with a plausibility bound, and deployed before the
Manifest release that sends it. Fields added together should travel together,
so Peacock can tell which reports carry them.

## Error Monitoring (Sentry, opt-in)

The backend integrates the Sentry NestJS SDK for optional error monitoring. It
is disabled unless the process environment provides `SENTRY_DSN`. This applies
equally to Cloud and self-hosted deployments; the bundled self-hosted
configuration simply leaves it unset by default.

- **Init**: `packages/backend/src/instrument.ts` is imported on the very first
  line of `main.ts` (before any other import). It calls
  `Sentry.init(buildSentryInitOptions(process.env))` only when the builder
  returns non-null. The option-building logic lives in
  `src/sentry/sentry-options.ts` (fully unit-tested); `instrument.ts` is a thin
  boot shell excluded from coverage like `main.ts`.
- **Scope**: error monitoring only. Performance tracing is explicitly disabled
  and the profiling package is not installed. Request headers, cookies, query
  parameters, bodies, user data, GenAI inputs/outputs, local variables, and
  breadcrumbs are disabled through the SDK's `dataCollection` options.
- **Error capture**: when enabled, `SentryModule.forRoot()` and
  `SentryGlobalFilter` are registered in `app.module.ts` for otherwise-unhandled
  errors. When disabled, neither is part of the Nest application.
- **Setup check**: when Sentry is enabled outside production,
  `GET /api/v1/debug-sentry` throws a test error. The controller is not
  registered in production.
- **Optional tags**: `SENTRY_ENVIRONMENT` and `SENTRY_RELEASE` may be supplied
  alongside `SENTRY_DSN`.

## Architecture Notes

- **Single-service**: In production, `@nestjs/serve-static` serves `frontend/dist/` with SPA fallback. API routes (`/api/*`, `/otlp/*`) are excluded.
- **Dev mode**: Vite dev server on `:3000` proxies `/api` and `/otlp` to backend on `:3001`. CORS enabled only in dev.
- **Body parsing**: Disabled at NestJS level (`bodyParser: false`). Better Auth mounted first (needs raw body), then `express.json()` and `express.urlencoded()`.
- **QueryBuilder API**: Analytics and ingestion services use TypeORM `Repository.createQueryBuilder()` instead of raw SQL. The `addTenantFilter()` helper in `query-helpers.ts` applies multi-tenant WHERE clauses. Only the database seeder and notification cron still use `DataSource.query()` with numbered `$1, $2, ...` placeholders.
- **PostgreSQL time functions**: `NOW() - CAST(:interval AS interval)`, `to_char(date_trunc('hour', timestamp), ...)`, `timestamp::date`.
- **Better Auth database**: Uses a `pg.Pool` instance passed directly to `betterAuth({ database: pool })`. See `packages/backend/src/auth/auth.instance.ts`.
- **PostgreSQL container**: `docker run -d --name postgres_db -e POSTGRES_USER=myuser -e POSTGRES_PASSWORD=mypassword -e POSTGRES_DB=mydatabase -p 5432:5432 postgres:16`
- **Validation**: Global `ValidationPipe` with `whitelist: true`, `forbidNonWhitelisted: true`. Explicit `@Type()` decorators on numeric DTO fields.
- **Routing cache sync across instances**: `RoutingCacheService` (tiers, providers, keys, header tiers, specificity, model params) and the discovered-model cache live in each process's memory with a 2-min TTL. Every `invalidateAgent` / `invalidateTenant` is also appended to the `cache_invalidations` table by `RoutingCacheSyncService`, which every instance polls once a second, so the proxy on every instance picks up a routing write within ~1s. A tenant invalidation also makes each instance re-read that tenant's custom provider prices (`ModelPricingCacheService.reloadCustomPrices`). Management surfaces that resolve the agent through `ResolveAgentService.resolve()` (uncached) read their own writes: `RoutingCacheFlushInterceptor` (global) holds a mutating response until its invalidations are committed (the MCP controller, which writes its own response, flushes explicitly), and the resolver catches up on the feed first. Route any new routing-config write through `invalidateAgent` / `invalidateTenant`, never a local-only cache delete.
- **Agent key auth caching**: `AgentKeyAuthGuard` caches verified API-key context in-memory for 5 minutes, but checks that the key row is still active on every request so rotation and deletion apply across replicas immediately. When the query that checks the key fails, the request is refused as a temporary fault (`M500`), never as a bad key (`M005`), and neither cache changes. The answer is a real HTTP 503 for streaming callers too, so their SDKs retry it. That refusal is not recorded: the key was not verified.
- **Database migrations**: TypeORM migrations are version-controlled in `src/database/migrations/`. `synchronize` is permanently `false`. Migrations auto-run on boot by default, gated by `RUN_MIGRATIONS_ON_BOOT` (default `true`; disable for multi-replica deploys). `migrationsTransactionMode` is `'each'` (one transaction per migration, not one for the whole run) because some `agent_messages` index migrations run `CONCURRENTLY`, which PostgreSQL forbids inside a shared transaction. The CLI DataSource is at `src/database/datasource.ts`. Better Auth manages its own tables separately via `ctx.runMigrations()`.
- **SSE**: `SseController` provides `/api/v1/events` for real-time dashboard updates. All tabs of one login share a single connection through a SharedWorker (`services/event-stream.worker.ts`): browsers allow 6 HTTP/1.1 connections per origin, so one stream per tab blocked the 7th. Tabs fall back to their own `EventSource` when the worker cannot start. A new event type must be added to `STREAM_EVENTS` in `services/event-stream-types.ts`.
- **Notifications**: Cron-based threshold checking, supports Mailgun + Resend + SendGrid email providers.
- **LLM Routing**: Two-layer routing system with provider key management (AES-256-GCM encrypted) and OpenAI-compatible proxy at `/v1/chat/completions`:
  - **Complexity tiers** (_being retired_ — see [Routing deprecation](#routing-deprecation-legacy-vs-clean-cohorts)): 4 tiers (simple/standard/complex/reasoning) based on request content scoring with 31 weighted keyword dimensions. Per-agent, gated by `complexity_routing_enabled`; agents with it off route everything to the `default` tier.
  - **Specificity routing** (opt-in; _being retired_): 9 task-type categories (coding, web_browsing, data_analysis, image_generation, video_generation, social_media, email_management, calendar_management, trading). When enabled, overrides complexity tiers. Detection uses keyword analysis on the last user message + tool name heuristics. Categories defined in `shared/src/specificity.ts`, keywords in `scoring/keywords.ts`, detection in `scoring/specificity-detector.ts`.
  - **Resolution order**: header tier (if a rule matches) → explicit `model` from the request body → specificity check (if any category active) → complexity scoring → tier assignment → provider/model resolution → proxy forward.
  - **Explicit `model` in the body** (OpenAI-compatible surfaces only — on the Anthropic Messages API too, `auto` routes normally and a concrete model is an explicit route): `auto` means "route me". Any other value first resolves against the agent's discovered models. If the model is not catalogued, a provider-qualified ID (`openai/gpt-new`) may still route through that provider when its credentials are enabled on the key; a bare ID may do the same only when its provider and auth route are unambiguous. The provider then decides whether the model exists, and real provider errors can reach Auto-fix. Otherwise the request returns M302. A matching **header tier outranks it** — that rule is an override the operator configured on purpose, and the `model` field is mandatory in every OpenAI SDK, so most agents send a name they cannot change.
  - **Kept long-term**: **default routing** (one model + up to 5 fallbacks) and **custom routing** (header-triggered tiers).

### Routing deprecation: legacy vs clean cohorts

Complexity routing (simple/standard/complex/reasoning) and task-specific / specificity routing (the 9 categories) are **being retired**. We are keeping **default routing** and **custom (header) routing**. In this phase the routing _engine_ is unchanged — nothing is migrated or deleted — but the dashboard **hides the retiring surfaces from agents that never used them**.

**The gate is per-agent and keyed off config-presence, _not_ per-user signup date.** An agent is **legacy** (still sees the deprecated surfaces) if _any_ of these is true:

- complexity routing is enabled for it (`complexity_routing_enabled`), **or**
- a non-`default` tier has an `override_route`, **or**
- a specificity category is active or has an override.

Otherwise the agent is **clean** and gets the simplified view. The signals live in `packages/frontend/src/pages/Routing.tsx` (`legacyComplexityVisible` / `legacySpecificityVisible` / `isCleanAgent`) and are **sticky per agent** within a session — once a surface is revealed for an agent we keep it (so toggling complexity off mid-session doesn't yank the control away), but the stickiness compares the remembered agent against the current one, so switching agents re-evaluates from the new agent's own config and never carries a legacy reveal onto a clean agent.

|                              | Clean agent                          | Legacy agent                                                |
| ---------------------------- | ------------------------------------ | ----------------------------------------------------------- |
| Routing page                 | One unified view, **no tabs**        | Tabbed view (Default / Task-specific / Custom)              |
| "Route by complexity" toggle | Hidden                               | Shown                                                       |
| Task-specific tab            | Hidden                               | Shown                                                       |
| Custom (header) routing      | Shown (cards + "Create custom tier") | Shown                                                       |
| Deprecation banners          | None                                 | Shown on each retiring surface (`RoutingDeprecationNotice`) |

**This is by _agent_, not by user.** "Old users keep routing, new users don't see it" is the right intuition but imprecise — the real axis is each agent's own config:

- **New user** → every agent is clean (nothing was ever configured) → simplified view everywhere.
- **Old user, existing agent that used complexity/task-specific** → stays legacy → full surfaces + banners, behavior untouched.
- **Old user creating a _new_ agent** → the new agent is **clean** (it has no complexity/specificity config of its own), so it gets the **simplified view** — even though the user is "old". An old user whose agent long ago stopped using these (no active config left) is likewise treated as clean.

Dev seeding (`packages/backend/src/database/seed-cohorts.ts`, `seedRoutingCohorts`) creates two demo logins so both states are visible side by side: `admin@manifest.build` (clean — Default + Custom only) and `olduser@manifest.build` (legacy — complexity + task-specific visible). Both passwords are `manifest`. Seeding is idempotent.

Still to come (not in this phase): a migration assistant (task-specific → header rules, complexity → collapse to default) and a committed end date.

## Autofix (self-healing via Phoenix)

**Autofix** repairs a failing request before the next hop of the fallback chain runs. When an agent request fails with a **repairable request-side 4xx** (default allow-list `400,404,422` — never 401/403/429/5xx), Manifest hands the failed request + normalized provider error to an external healing service (**Phoenix**), gets back a patched request, and resends it **once** on the same transport. It runs **before** `shouldTriggerFallback` on the primary **and on every failed fallback hop** (`proxy-fallback.service.ts` `maybeHealFallback()`): a fallback model that rejects a request-side param can carry its own Phoenix patch, and retrying it in place recovers the request instead of recording a dead hop and burning the rest of the chain. The fallback chain remains the safety net when healing doesn't clear the error. It is available to every tenant and toggled **per agent** (`agents.autofix_enabled`); consent is enforced inside `maybeHeal()` for primary and fallback alike.

**Per-agent default is deployment-mode-dependent.** `agents.autofix_enabled` is **nullable**: `NULL` means "no explicit choice — inherit the mode default", which is **ON in cloud, OFF in self-hosted** (resolved by `AutofixService.resolveEnabled()` via `isSelfHosted()`, computed once at boot). An explicit `true`/`false` (the user flipping the Settings toggle) always wins. The `GET/PATCH …/autofix` endpoints return the _resolved_ effective value, so the UI shows the right default state without persisting one. Migration `1799000300000` drops the old blanket `false` default and resets pre-feature `false` rows to `NULL` so they inherit the mode default.

**Scope:** non-streaming responses + streaming that fails before the first byte (a repairable 4xx makes `providerResponse.ok=false` before any client bytes are sent). **One attempt per hop — there is no retry budget.** If the single patched retry still fails, Manifest reports the outcome to Phoenix and hands off to the next fallback.

**Explicit models use provider passthrough.** A concrete model that is missing from Manifest's discovered catalog still routes when its provider can be identified and the matching credential is enabled on the key. The provider—not the cached catalog—is authoritative on whether the model exists. A real provider `model_not_found` response follows the standard `maybeHeal` path, so Phoenix receives the actual provider/auth/protocol/error and any renamed model is re-resolved through the same passthrough logic. M302 remains for requests with no unambiguous connected provider route (for example, an unknown bare ID or a bare ID spanning multiple auth connections); those requests never contacted a provider and are not synthesized into Autofix failures.

**Code:** `packages/backend/src/routing/autofix/`

- `autofix.service.ts` — `maybeHeal()` gates on (globally enabled + repairable status + circuit breaker closed + agent opted in), then `runHealOnce()` does one heal + one reforward. Any throw degrades to the original provider error (never a Manifest 500). The per-agent consent flag is read from the database on every repairable failure so enable and disable changes take effect across all replicas immediately. **Circuit breaker:** after 3 consecutive heal-call transport failures the breaker opens for 30s and `maybeHeal()` skips healing (returns null → straight to fallback), so a slow/down Phoenix stops adding latency to every repairable 4xx; any successful round-trip clears the streak.
- `healing-client.ts` — the `HealingClient` port + `HEALING_CLIENT` DI token. Chosen at boot in `autofix.module.ts` from `NODE_ENV` alone: `HttpHealingClient` against the `AUTOFIX_URL` constant in production, the in-process **`MockHealingClient` in dev/test**. There is no URL to configure, so there is no "healer not wired" state to fall back from — which is why the old inert `NoopHealingClient` is gone. The mock's hardcoded catalog stays off real traffic because it is unreachable in production.
- `phoenix.types.ts` — the wire contract. `provider-error-normalizer.ts` — turns a raw 4xx body into `{message,type,param,code}`. `autofix.types.ts` — internal `AutofixRecord` / `AutofixChainEntry`.
- `autofix-health-probe.ts` — on boot (`OnApplicationBootstrap`), in production only, pings Phoenix `GET /api/health` once (fire-and-forget, never blocks/fails boot) and warns if unreachable — so blocked egress or a down Phoenix surfaces at deploy, not on the first repairable 4xx.
- **Contract guardrail (anti-drift):** `phoenix.types.ts` is kept in lockstep with Phoenix's OpenAPI, vendored at `contract/phoenix-openapi.yaml`. `__tests__/phoenix-contract.spec.ts` (ajv) fails CI if the status enums or required fields drift — the status unions live as `as const` arrays (`HEAL_STATUSES`/`ISSUE_STATUSES`/`OUTCOME_STATUSES`) so they're compared to the spec at runtime. Refresh with `npm run contract:refresh --workspace=packages/backend` (uses `gh`; needs read access to the private `mnfst/phoenix`). `.github/workflows/phoenix-contract-drift.yml` flags weekly when the vendored copy falls behind Phoenix `main` (needs a `PHOENIX_CONTRACT_TOKEN` secret).
- **Hooks:** `proxy.service.ts`, after the primary forward and _before_ `shouldTriggerFallback`; and `proxy-fallback.service.ts` (`maybeHealFallback()`), after each failed fallback forward, when the hop carries a wire body and a `retryWireBody` hook. `ProxyResult.autofix` threads the primary record to the recorder; a healed fallback hop records the original failure as its own terminal provider attempt plus the patched retry.

**Self-hosted identity is an identifier, not a credential.** A self-hosted install with no `AUTOFIX_HEALING_API_KEY` announces `X-Manifest-Instance: <install_id>` on every Phoenix call, alongside `X-Manifest-Version` and `X-Manifest-Harness` (the header keeps its name on purpose: it is a contract with Phoenix, where "harness" means the tool platform). That id is the **same anonymous `install_metadata.install_id` the telemetry sender uses** — one identity per install, so Phoenix heal history and Peacock telemetry can be correlated on it. It is deliberately not secret and there is **no registration handshake**: Phoenix creates the instance row the first time it sees an id. A handshake would only have carried `version`, which already rides on every request.

The id is minted lazily by `InstallIdService.getOrCreate()` (exported from `TelemetryModule`), so an install that never enables Autofix and never reports telemetry never creates one. Creating the row does **not** start telemetry: `TelemetryService` gates every send on `MANIFEST_TELEMETRY_DISABLED` independently, so the opt-out still holds. Consequence to keep in mind: because there is no secret, `PATCH /api/heal-attempts/{healAttemptId}` is spoofable by anyone who learns an install id, and those outcomes feed Phoenix's patch adjudication — that path wants server-side sanity checks rather than trusting the reported outcome.

**Phoenix = [`mnfst/phoenix`](https://github.com/mnfst/phoenix)** (separate repo). Contract (v2):

- `POST /api/heal` — body `{traceId, provider, api, url?, request, response:{statusCode, error:{message,type?,param?,code?}}}`. **`traceId` is required** (Phoenix rejects a body without it) and **the provider error is nested under `response`** (a flat `providerError` is rejected), and `api` is the proxy `apiMode` verbatim (`chat_completions` | `responses` | `messages`). The response is discriminated on `status`: `patched` / `unverified` (both carry `healedBody` + `healAttemptId` → apply the patch and resend; `patched` = verified issue, `unverified` = fresh patch) | `resolving` (Phoenix is still authoring a fix — nothing to resend) | `no_patch`. Also returns `issueId`, `patchId?`, `operations?`.
- `PATCH /api/heal-attempts/{healAttemptId}` — report the retry outcome `{retryStatusCode, error?}` (`error` required when ≥400). Fire-and-forget; Phoenix decides succeeded/failed. Only possible when a patch handed out a `healAttemptId` — `no_patch`/`resolving` carry none, so those outcomes are **not** reported.
- `traceId` is stable across the logical request (Manifest reuses the internal `groupId`).

**Recording separates the request verdict from attempt audit.** `requests.autofix_status` is the one outcome for the logical request; only `retry_succeeded` means the request was recovered by Autofix. Actual provider calls remain `agent_messages` rows with their own `status`. When Manifest sends a patched retry, the related attempt rows use `autofix_applied`, `autofix_group_id`, `autofix_role`, and `autofix_operations`; Phoenix's decision metadata is exposed by the entity as `autofix_decision` (`{status,issueId,patchId,healAttemptId,explanation}`) and mapped to the retained physical column `autofix_phoenix`. A Phoenix consultation that produces no patched retry must not create a fake provider attempt.

**Frontend:** `pages/SettingsAutofixSection.tsx` — a single on/off toggle in the per-agent **Settings** page (shown for every agent; `services/api/routing.ts` `getAutofix`/`updateAutofix`; `.settings-switch` styling). `components/RequestDrawer.tsx`, the side panel a click on a request row opens, shows the Autofix outcome.

**Self-hosted consent is once, and rides on the per-agent enable.** On self-hosted, consent is remembered via `install_metadata.autofix_consented_at` — a single nullable column on the existing telemetry singleton. Consent is recorded by **any** enable path: the per-agent `PATCH …/autofix` with `enabled: true` (a disable never mints it), the enable-all endpoint, the Autofix switch on first agent creation, and duplicating a key that has Autofix on (the copy keeps the stored flag, `NULL` included). The singleton row is upserted, minting an `install_id` if telemetry never did — so consent alone never starts telemetry.

**The sidebar carries no Autofix card, and the notification bell carries no "Autofix is inactive" items.** Neither surface nags about Autofix, and the cards promoting the self-healing product are gone. The sidebar carries no announcement card at all. The per-key **Settings** toggle (`SettingsAutofixSection.tsx`) is the enablement path in the dashboard.

`POST /api/v1/autofix/enable-all` remains as an API-level fleet backfill (no dashboard caller): it runs `UPDATE agents SET autofix_enabled = true` for every live, non-playground agent in the tenant (**including any previously turned off**), invalidates the per-tenant config cache, records consent, and returns the refreshed workspace status. Soft-deleted agents are left alone so resurrecting one doesn't silently arrive with Autofix on.

`GET /api/v1/autofix/status` → `{ any_enabled, enabled_agents, disabled_agents, needs_enable_all, consented }`. `needs_enable_all` is kept for API compatibility but no UI consumes it; with the sidebar card gone, no dashboard surface consumes `disabled_agents` either. The per-agent PATCH busts the cached status (`${tenantId}:/api/v1/autofix/status`) on both enable and disable. Cloud never consults or writes the consent — `consented` is always true there.

**Endpoints:** `GET/PATCH /api/v1/routing/:agentName/autofix` → `{ enabled, consented }`; `GET /api/v1/autofix/status`; `POST /api/v1/autofix/enable-all`.

**Env:** `AUTOFIX_HEALING_API_KEY` (sent as `x-api-key`; cloud only — self-hosted sends its install id instead), `AUTOFIX_GLOBAL_ENABLED` (`false` disables Autofix everywhere, and is the hard opt-out; default on), `AUTOFIX_TIMEOUT_MS` (per heal call, default `10000`), `AUTOFIX_REPAIRABLE_STATUSES` (default `400,404,422`). The healer URL is the `AUTOFIX_URL` constant, not an env var.

## Model deprecation notes

When a provider deprecates a model or schedules its shutdown, the dashboard shows a small tag next to the model's name, and the header bell lists the models a key still routes to once the shutdown is imminent or has passed. In-app only: no email, no database table, no migration.

- **Data**: a public JSON catalogue, `https://manifest.build/models/catalog.json` (version 1: `{ version, generated_at, imminent_days, providers[{ slug, name, aliases, url }], models[{ provider, model, outcome, announced_on, shutdown_on, replacement, url }] }`). `ModelDeprecationCatalogService` (`model-deprecations/`) keeps it in memory: fetched at boot without blocking startup, then on an hourly tick that only refetches a copy older than 23 hours (so a failed fetch is retried within the hour), one shared in-flight request, `If-None-Match` with a 304 short-circuit, 10 s timeout, 4 MB cap enforced while streaming. The document is parsed and validated before the swap; an unknown `version` or an invalid document is rejected, the last good copy is kept, and one warning is logged per outage. There is **no bundled seed**: with no catalogue every lookup answers null and the feature shows nothing. The request is a plain GET that sends nothing about the install. Env: `MODEL_DEPRECATIONS_URL`, `MODEL_DEPRECATIONS_DISABLED`.
- **Matching** (`model-deprecation-matcher.ts`): the gateway provider id is resolved through the registry (`PROVIDER_BY_ID_OR_ALIAS`, then `normalizeProviderName`), and its id and aliases are looked up in the catalogue's `providers[].aliases`. **No provider mapping is hard-coded in the gateway.** Model ids are compared whole, case-insensitively, after stripping only what the gateway adds: the `-subscription` suffix, and for OpenRouter a `:free` / `:nitro` style variant when the exact id is not listed. Never across providers, never on a stripped date or version: a wrong warning is worse than a missing one.
- **Level** (`model-deprecation-level.ts`), against today's UTC date: `retired` (outcome `fails`, shutdown reached), `redirected` (outcome `redirected`, no shutdown date or reached), `imminent` (shutdown within the catalogue's `imminent_days`, inclusive), `scheduled` (later), `deprecated` (outcome `fails`, no date).
- **Endpoint**: `GET /api/v1/model-deprecations` → `{ items, routed }` (`ModelDeprecationsService.getForTenant`). `items` is every deprecated `(provider, model)` among the tenant's stored routes and discovered models, keyed by the ids the gateway uses, so the frontend looks tags up without redoing the matching. `routed` is one entry per **live** routing rule pointing at a deprecated model (`agent`, `agent_display_name`, `where` = `tier` / `specificity` / `header`, `where_name`, `role`); liveness mirrors `ResolveService` (default tier or scoring tiers depending on `complexity_routing_enabled`, active specificity rows, enabled header tiers). With no tenant or no catalogue it answers empty without a query. Any future CLI or MCP exposure must call the same service.
- **Frontend**: `services/model-deprecations-store.ts` holds the response (refreshed by the bell on its own cadence) and exposes `getDeprecation(provider, model)`; `components/ModelDeprecationTag.tsx` renders the tag in the routing primary chip, fallbacks, header tiers and the model picker; `NotificationBell.tsx` lists `routed` entries whose level is `imminent` or `retired`, one item per (agent, provider, model, level), read state in the `manifest_notif_read` localStorage set. The bell carries no Autofix items.

## Model catalog

Manifest publishes a **model catalog**: the providers the dashboard offers, and for every provider and every way of connecting to it (`api_key`, `subscription`), the models offered and what is known about them (name, wire id, lifecycle, context window, modalities, capabilities, price). Manifest publishes it as versioned JSON snapshots (schema version 1), **signed with Ed25519**; how they are produced is outside this repo.

- **Client**: `ModelCatalogService` (`model-catalog/`) applies a snapshot only when its `X-Catalog-Signature` verifies against a pinned key (`PINNED_CATALOG_KEYS` in `model-catalog-signature.ts`) or one in `MODEL_CATALOG_PUBLIC_KEYS`; unsigned or tampered snapshots are refused. It keeps the last good copy, never moves back to an older one (compared by the signed `generated_at`), and tells listeners (`onChange`) about each new version. The last applied snapshot is also saved, signature included, in `model_catalog_snapshots` (`ModelCatalogStore`), checked again and used at the next boot, so routes to models only the catalog lists survive a restart while the catalog is unreachable.
- **Provider grids come from the catalog** (`GET /api/v1/provider-catalog`, `provider-offer.ts`). The catalog alone decides which providers the Models page (**+ Add**, `providerChoices()` in `services/connections.ts`), the store itself and the onboarding offer, their order, name, description, logo (a `data:` image), key link, and whether a connection is closed to new sign-ups. **Gateway code never adds a provider**: one the catalog does not list or hides is not offered, even though its setup code is still here. Code only decides how a listed connection connects: `builtin` (this gateway's setup flow) or `compatible` (`api_key` only: an OpenAI- or Anthropic-compatible base URL and models from the catalog). A connection neither way can serve is dropped. Without a catalog, the list bundled at release time (`catalog-provider-seed.gen.ts`, refreshed with `npm run catalog:refresh --workspace=packages/backend`) is used, so offline installs show a catalog list too.
- **Compatible providers need no gateway code**, and are providers like any other: `vercel`, never `custom:<uuid>`, with several keys, access per key, prices and usage under their own id. They connect through the regular route (`POST /api/v1/routing/:agentName/providers`): `ProviderService` accepts an id the registry does not know when the catalog gives its address. That address is stored with the connection, in `tenant_providers.region`, as `openai:<base URL>` or `anthropic:<base URL>` (`common/utils/compatible-endpoint.ts`), so requests keep working while the catalog is unreachable; `connectionEndpoint()` reads it, and API answers hide it (`displayRegion`). Their model list is the catalog's (`catalogModelList`): `ModelDiscoveryService` stores it on connect and `CatalogConnectionSyncService` stores it again on each new version. A base URL is never typed by the user, must be https on a public host, and is checked again in `model-catalog.parser.ts`, because users' keys are sent there. A custom provider's alias cannot be the id of a catalog provider.
- **The catalog completes model lists, it never replaces them**: `ModelDiscoveryService` appends `catalogAdditions()` (`catalog-model-additions.ts`) at read time, never writing them back. What it adds depends on what the connection knows:
  - an API key whose provider answered with a list only gets models the catalog first saw (`first_seen_at`) after that answer: what the provider left out, this key cannot use;
  - a subscription, or a connection with an empty list, gets every active model it lacks, matched with the rules of subscription discovery (`isListedSubscriptionModel`), minus `isRegionRestricted` plan models;
  - a connection whose models depend on its region (`REGIONAL_PROVIDERS` in `catalog-connection.ts`: Bedrock and Alibaba API keys) gets nothing, and keeps its "Refresh models" button;
  - **local connections (Ollama, LM Studio, llama.cpp) get nothing**: their models are whatever the user pulled. The catalog only decides whether their tile is offered, and the parser drops any local model a document carries.

  Never added: `PROVIDER_BLOCKLIST` ids, retired and deprecated models, `:batch` variants, models that answer with anything but text. Nothing stored is removed: models only the user's key can see stay, and a shut-down model stays on the routes that use it, flagged by the deprecation notes. A route to a model only the catalog lists stays available while the catalog says it is served (`stillServed`), and a model a connection lists itself wins over the same id from the catalog (`ownModelsFirst`). The per-agent model cache remembers the catalog version it was built with, so a new version applies on the next read. The dashboard hides every "Refresh models" control for connections whose list the catalog completes (`modelsFromCatalog`); the model picker still refreshes stored lists in the background, at most every 10 minutes for those.

- **A retired plan model is no longer offered.** A subscription lists its models from the gateway's own data, so the catalog's word decides (`retiredFromPlan`, `DiscoveredModel.retired`): `/v1/models`, the MCP model tool, the model picker and the suggested chains skip it (`offeredModels()`). It stays valid on the routes that already use it. A pay-per-token key is never judged: its provider's own list wins. When a plan drops a model, take it out of `knownModels` too, for installs without the catalog.
- **Names and logos in the dashboard**: look a provider up with `getProvider()` / `resolveProviderId()` and draw it with `providerIcon()`, never with `PROVIDERS.find()`: they know the providers only the catalog lists (`provider-catalog-store.ts`, loaded once by `App`). A one-colour logo uses `currentColor` in the catalog, and `CatalogLogo` paints it in the text colour, so it shows in dark mode.
- **Names and request parameters come from the catalog too.** `withCatalogNames()` names a listed model its provider gives only an id for; a provider's own name stays. `CatalogParamSyncService` hands the `params` of each version to `ProviderParamSpecService.applyCatalog()`, where they replace the modelparams.dev entry of the same (provider, auth type, model); models without them keep modelparams.dev's.
- **Status**: `GET /api/v1/model-catalog/status` → `{ enabled, url, loaded, version, generatedAt, fetchedAt, models, providers, lastError }`.
- **Check now (self-hosted only)**: `POST /api/v1/model-catalog/refresh` fetches the catalog immediately instead of at the next 5-minute poll and returns the status plus `applied`. Cloud answers 404 (a call would refresh one replica of many). Surfaces: the "Check for model updates" button in the header of the Models page (`components/CatalogUpdateButton.tsx`, shown when `isSelfHosted`) and `mnfst catalog refresh` / `mnfst catalog status`. There is still no per-provider "Refresh models" button for catalog connections.

## Providers & Models

### Provider Registry (Single Source of Truth)

All provider definitions live in `packages/shared/src/` (`SHARED_PROVIDERS`); `common/constants/providers.ts` (`PROVIDER_REGISTRY`) re-exports it for backend use. This is the **only** place to define provider IDs, display names, aliases, and OpenRouter prefix mappings. Never hardcode provider names elsewhere — always import from the registry.

The registry exports derived maps used throughout the codebase:

- `PROVIDER_BY_ID` — lookup by canonical ID (e.g. `anthropic`, `gemini`)
- `PROVIDER_BY_ID_OR_ALIAS` — lookup by ID or alias (e.g. `google` → gemini entry)
- `OPENROUTER_PREFIX_TO_PROVIDER` — OpenRouter vendor prefix → display name (e.g. `openai` → `OpenAI`)
- `expandProviderNames()` — expands a set of names to include aliases

**Do NOT duplicate the provider list here.** Read `PROVIDER_REGISTRY` in `common/constants/providers.ts` for the current list of supported providers, their IDs, aliases, and OpenRouter prefix mappings.

**Custom providers have an `alias`** (`custom_providers.alias`, nullable, unique per tenant case-insensitively): the readable prefix their models publish under in `/v1/models` (`vercel-ai-gateway/alibaba/qwen-3-14b` instead of `custom:<uuid>/alibaba/qwen-3-14b`). It defaults to the provider name, is editable at creation and later, and the proxy accepts **both** the alias form and the internal `custom:<uuid>/…` form in the `model` field, so existing client configs keep working. Existing rows were backfilled on upgrade. Do not add a third naming scheme.

**Lists no catalog can know are read again when the model picker opens** (`POST /api/v1/routing/:agentName/sync-models`, a background call that answers `{ changed }`):

- Ollama's list is replaced by what is pulled now (`ModelDiscoveryService.refreshLocalLists`); a server that is off keeps its list.
- LM Studio, llama.cpp and hand-added custom providers go through `CustomModelSyncService`: it reads the server's `/models` and **only adds** models the server had never listed before. `custom_providers.known_models` remembers what it listed, so a model the user left out stays out. Names, prices and limits the user typed are never touched, and nothing is removed. Choosing other models or another base URL clears `known_models`, and the server is read right after the save to fill it again.
- Local servers are read every time, the others at most every 10 minutes per provider and process. A server without `/models` stays manual.

The dashboard shows no "Refresh models" button on the routing page or in the picker for these.

### Adding a New Specificity Category

1. Add the category ID to `SPECIFICITY_CATEGORIES` in `packages/shared/src/specificity.ts`
2. Add keywords to `DEFAULT_KEYWORDS` in `packages/backend/src/scoring/keywords.ts` (new dimension with weight 0)
3. Add the dimension to `DEFAULT_CONFIG.dimensions` in `packages/backend/src/scoring/config.ts`
4. Add the category → dimensions mapping in `DIMENSION_MAP` in `packages/backend/src/scoring/specificity-detector.ts`
5. Optionally add tool name prefixes in `TOOL_NAME_PATTERNS` in the same file
6. Add a `StageDef` entry to `SPECIFICITY_STAGES` in `packages/frontend/src/services/providers.ts`
7. Add test prompts to `packages/backend/src/scoring/__tests__/specificity-coverage.spec.ts`

The `specificity_assignments` table and UI components handle new categories automatically — no migrations or frontend changes needed beyond the stage definition.

### Adding a New Provider

1. Add entry to `SHARED_PROVIDERS` in `packages/shared/src/` (re-exported to the backend as `PROVIDER_REGISTRY` in `common/constants/providers.ts`)
2. Add `FetcherConfig` in `model-discovery/provider-model-fetcher.service.ts`
3. Add `ProviderEndpoint` in `routing/proxy/provider-endpoints.ts`
4. Add `ProviderDef` in `frontend/src/services/providers.ts`

### Model Discovery

Each provider's model list is fetched from **that provider's own API first**. If the native API fails or returns no models (some providers like MiniMax don't have a `/models` endpoint), the system falls back to building a model list from the OpenRouter pricing cache for that provider. A connection that already has a list keeps it when a refresh fails (network error, timeout, 401, 408, 429, 5xx except 501): `fetch()` then throws `ModelListUnavailableError`. The refresh of one connection answers with an error; a refresh of every connection logs it and goes on. A 403 or 404 still uses the fallback, because a provider without a readable list answers that every time.

```
User connects provider (POST /routing/:agent/providers)
  → ProviderModelFetcherService.fetch(providerId, apiKey)
    → calls provider's /models endpoint (e.g. api.anthropic.com/v1/models)
    → if 0 models returned: buildFallbackModels() from OpenRouter cache
  → ModelDiscoveryService.enrichModel()
    → looks up pricing from OpenRouter cache (PricingSyncService)
    → computes quality score
  → saves to tenant_providers.cached_models (JSONB column)
  → recalculates tier assignments
```

- `ProviderModelFetcherService` — config-driven fetcher with parsers for each provider API format (OpenAI-compatible, Anthropic, Gemini, OpenRouter, Ollama)
- `ModelDiscoveryService` — orchestrator that decrypts keys, fetches, enriches with pricing, caches results. Falls back to OpenRouter cache when native API is unavailable.
- **Subscription plans** — the curated `knownModels` in `SUBSCRIPTION_PROVIDER_CONFIGS` are joined by the active subscription entries modelparams.dev lists for that provider (`listSubscriptionCatalogModels` in `routing/routing-core/modelparams-model-listing.ts`, read through `ProviderParamSpecService`, which lives in its own `ProviderParamSpecModule` so discovery can import it). An entry's `wireId` is the id sent upstream (`k3.1-pro` for `kimi-k3.1-pro`), and its `contextWindow` / `modalities` fill the model row. Retired and deprecated entries and `PROVIDER_BLOCKLIST` ids are skipped; the curated list keeps priority. Add new plan models to modelparams.dev, not to the configs.
- `cached_models` — per-provider JSONB column on `tenant_providers` table
- Discovery runs synchronously on provider connect (user sees models immediately)
- "Refresh models" button triggers `POST /routing/:agent/refresh-models`

### Model Pricing

All pricing comes from a single source:

- **OpenRouter API** (public, no key needed, fetched daily via cron + on startup) — provides pricing for all providers. Stored in-memory by `PricingSyncService`. No hardcoded pricing data anywhere.

`ModelPricingCacheService` reads from the OpenRouter cache and attributes models to their real provider using OpenRouter vendor prefixes (via `OPENROUTER_PREFIX_TO_PROVIDER`). Unsupported community vendors stay under "OpenRouter".

**Priority order for model lists**: (1) Provider's native `/models` API, (2) OpenRouter cache filtered by vendor prefix. OpenRouter is the fallback, not the primary source. When a provider's native API works, its model list takes precedence.

### Where Models Appear

| Page                                    | Source                                                                              | What's shown                                                                      |
| --------------------------------------- | ----------------------------------------------------------------------------------- | --------------------------------------------------------------------------------- |
| **Model Prices**                        | `ModelPricingCacheService.getAll()`                                                 | All models from OpenRouter cache, attributed to real providers                    |
| **Routing (available models)**          | `ModelDiscoveryService.getModelsForAgent()`                                         | Only models from user's connected providers (discovered via native API)           |
| **Routing (tier assignments)**          | `TierService` (`routing-core/route-helpers.ts` `effectiveRoute`/`unambiguousRoute`) | Auto-assigned from discovered models based on quality/price scoring               |
| **Requests / Overview attempt details** | Stored in `agent_messages.model` column                                             | Raw model name from telemetry, display name resolved via `model-display.ts` cache |

## Releases

Most workspace packages are **not published to npm**: `packages/backend`, `packages/frontend`, `packages/shared`, and `packages/manifest` are all `private: true`. Manifest itself ships as the Docker image at `manifestdotbuild/manifest` (built from `docker/Dockerfile`).

`packages/cli` is the exception: it publishes to npm as **`manifest`**, and as **`mnfst-gateway-cli`**, the name it had before, so that those installs keep getting updates. Both names carry the same tarball at the same version. The workspace keeps the name `mnfst-gateway-cli`, because `packages/manifest` is already the workspace called `manifest` and npm refuses two workspaces with one name: `.github/scripts/publish-cli-as.sh` packs the workspace, renames the package outside the repository and publishes it, once per name. `manifest` on npm was the Manifest SDK up to 7.4.0 (deprecated); its `latest` tag now points at the CLI, which is why the script names `--tag latest`, and why a Manifest release must never take a version from 7.0.0 to 7.4.0 (npm would answer that it is already published). The binary stays `mnfst`. Its version **tracks the Manifest release** — it has no changeset target of its own and stays in the `.changeset/config.json` ignore list. The `publish-npm` job in `release.yml` runs on the same `should_publish` gate as the Docker image: it stamps the version from `packages/manifest/package.json` onto all three files that carry it (`packages/cli/package.json`, `src/version.ts`, and the generated `SKILL_VERSION` in `src/skill-content.gen.ts`, which `skill-content.spec.ts` pins to package.json) via `npm run set-version --workspace=packages/cli`, builds shared then the CLI, and publishes both names with provenance. Re-running the workflow for an already-published version is a no-op, per name. Both names are published without a token, through npm trusted publishing: npmjs.com lists the workflow files it trusts for each package, by repository (`mnfst/manifest`) and file name, with direct `npm publish` allowed. `manifest` trusts `release.yml` and `publish-cli.yml`; `mnfst-gateway-cli` trusts `release.yml` only, so `publish-cli.yml` still passes the `NPM_TOKEN` secret for that name, which npm stops accepting for direct publishing in January 2027. Renaming the repository or one of these files breaks the publish with a 404 until the entry is added again on npmjs.com (entries cannot be edited, and a new one must publish within 2 days).

The one npm-published artifact in the repo is the **n8n community node** `n8n-nodes-manifest` (`integrations/n8n-nodes-manifest/`, currently v0.2.5). It is standalone — outside the npm workspaces, Turborepo, and Changesets — with its own build and publish flow. The repo-root `nodes/` and `credentials/` directories are identical mirrors of its sources (required by n8n's community-node scanner, which looks at the repo root).

### `packages/manifest/` is the canonical version

`packages/manifest/` is a **code-free shell package** that exists only to hold the canonical "Manifest version". It has no `src/`, no tests, no dependencies — just `package.json`, `README.md`, and (after the first release) a `CHANGELOG.md`. The real backend and frontend live under `packages/backend/` and `packages/frontend/` as before.

`.changeset/config.json` has `"ignore": ["manifest-backend", "manifest-frontend", "manifest-shared", "mnfst-gateway-cli"]`, so when a contributor runs `npx changeset`, **only `manifest` is a selectable target**. Bumps to `manifest-backend` / `manifest-frontend` / `manifest-shared` / `mnfst-gateway-cli` are silently discarded. Always target `manifest` regardless of which files you actually changed. A CI check (`scripts/check-changesets.js`, wired into the `changeset-check` job) enforces this: a changeset that targets an ignored package fails the PR, because it makes `changeset version` a no-op and breaks the Release workflow with "No commits between main and changeset-release/main".

### Adding a changeset

```bash
npx changeset
# → select "manifest"
# → choose patch / minor / major
# → write a one-line summary (this becomes the CHANGELOG entry)
```

Commit the generated `.changeset/*.md` file alongside your code. On merge to `main`, `release.yml` runs `changesets/action`, which opens (or updates) a `chore: version packages` PR bumping `packages/manifest/package.json` and appending to `packages/manifest/CHANGELOG.md`.

Changesets are **not** required on every PR — they're optional and only meaningful for changes you want in the changelog. Use `npx changeset add --empty` for purely internal work if you want an explicit "no release" marker.

### Cutting a Docker release

Merging the `chore: version packages` PR to `main` automatically publishes a new Docker image — no manual step required.

1. Merge the pending `chore: version packages` PR. `release.yml` detects the version bump in `packages/manifest/package.json` (by diffing `HEAD~1` against `HEAD`) and calls `docker.yml` as a reusable workflow.
2. The `publish` job reads `packages/manifest/package.json`, resolves the version automatically, and pushes `manifestdotbuild/manifest:{version}` + `{major}.{minor}` + `{major}` + `sha-<short>` to Docker Hub. The image is multi-arch (amd64 + arm64) and cosign-signed.
3. **Manually update the Docker Hub description** on hub.docker.com by copy-pasting the current contents of `docker/DOCKER_README.md`. (Automating this sync hit a wall because `docker-pushrm` and the Docker Hub web API need a personal-user PAT and the existing secrets are scoped to the org — tracked as a follow-up, not blocking releases.)

**Manual override:** `workflow_dispatch` on `Docker → Run workflow` still works for hotfixes and retags. Leave the `version` input blank to use `packages/manifest/package.json`, or pass a semver string to retag an older commit / publish a hotfix version. `latest`, `{major}` and `{major}.{minor}` only move when no higher stable version they cover is already published (`.github/scripts/docker-moving-tags.cjs`), so an older version gets its exact tag without downgrading the installs on them.

### Summary of what CI does on each trigger

| Trigger                                         | What happens                                                                                                                                                                                                                                  |
| ----------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| PR opened/updated (runtime files)               | `ci.yml` runs tests, lint, typecheck, coverage. `docker-smoke.yml` builds the amd64 image once and boots it in three smoke jobs; `docker.yml` validates the arm64 build (no push). `changeset-check` warns softly if no changeset is present. |
| Merge to `main`                                 | `release.yml` runs `changesets/action` to open or update the `chore: version packages` PR. No publish — the version on `main` hasn't changed yet.                                                                                             |
| Merge of `chore: version packages` PR           | `release.yml` runs again, detects the version bump in `packages/manifest/package.json`, and calls `docker.yml` as a reusable workflow. This pushes a new image tag to Docker Hub automatically.                                               |
| Manual `workflow_dispatch` on `Docker` workflow | Reads `packages/manifest/package.json` (or the `version` input override) and pushes a new image tag to Docker Hub. Used for hotfixes and retags.                                                                                              |

## Code Coverage (Codecov)

Codecov runs on every PR via the `codecov/patch` and `codecov/project` checks. Configuration is in `.github/codecov.yml`.

### Thresholds

- **Project coverage** (`codecov/project`): Must not drop more than **1%** below the base branch (`target: auto`, `threshold: 1%`).
- **Patch coverage** (`codecov/patch`): New/changed lines must have at least **auto - 5%** coverage (`target: auto`, `threshold: 5%`).

### CRITICAL: 100% Line Coverage Required

**Every PR must maintain 100% line coverage across all packages.** The codebase currently has full line coverage and every PR must preserve it. This means:

- All new source files must have corresponding tests with 100% line coverage
- All modified functions must have tests covering every line, including error paths
- **Patch coverage must be 100%** — no new uncovered lines allowed
- Check coverage of the files you changed locally (`npx jest <its spec> --coverage --collectCoverageFrom=<path under src/>`, see [Testing](#testing-run-what-you-touched-ci-runs-everything)); CI computes the full coverage

This applies to:

- New services, guards, controllers, or utilities in `packages/backend/src/`
- New components or functions in `packages/frontend/src/`
- New modules in `packages/shared/src/`

### Coverage Flags

| Flag       | Paths                    | CI Job               |
| ---------- | ------------------------ | -------------------- |
| `backend`  | `packages/backend/src/`  | Backend (PostgreSQL) |
| `frontend` | `packages/frontend/src/` | frontend             |
| `shared`   | `packages/shared/src/`   | lint                 |

### E2E Test Entities

When adding new TypeORM entities to `database/data-source-definitions.ts` (the entities array `database.module.ts` imports from), also add them to the E2E test helper (`packages/backend/test/helpers.ts`) entities array. Missing entities cause `EntityMetadataNotFoundError` in services that depend on them.
