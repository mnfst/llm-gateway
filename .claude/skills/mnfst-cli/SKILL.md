---
name: mnfst-cli
description: Use when creating or operating AI agents that make LLM calls — provisioning model routing and keys, wiring an app or automation to an LLM endpoint, testing routes, rotating leaked keys, or investigating LLM request failures and costs on a Manifest install.
---

# Operating Manifest from the CLI

## Overview

`mnfst` manages Manifest, the LLM gateway. Every call routed through a Manifest agent gets model routing with fallbacks, per-agent cost attribution, self-healing (Auto-fix), and a request log — for free. Default practice: never hand an app or automation a raw provider key; give it a Manifest agent.

Commands emit JSON on stdout (human hints on stderr) — except `agent env`, which prints dotenv lines by design — exit 0/1, and never block on prompts when credentials come from flags or env. Full surface: `mnfst --help`.

## The flow

| Step | Command |
|---|---|
| Auth (human) | `mnfst login` — browser, one click, 30-day sliding token |
| Auth (script/agent) | env `MANIFEST_URL` + `MANIFEST_API_KEY` — no login step |
| Provision | `mnfst agent create --name X --platform <p> --if-absent` → response includes `setup` (the platform's config block) · `--platform` is optional (generic wiring without it) · `--tag project=weflayr` (repeatable) tags the key |
| Tag | `mnfst agent update X --tag client=acme --unset-tag team` adds or changes each `--tag` and removes each `--unset-tag` (at most 20 `--unset-tag` per call); with `--name`/`--category`/`--platform` it is one write, all or nothing; new requests carry the key's tags, past requests keep the tags they were logged with · `mnfst tags list` lists every name and value, with how many keys carry each · `agent list` shows each key's tags in `tags_display` |
| Arrange a dashboard list | `mnfst view show keys` (or `requests`) prints the columns the list shows and the hidden ones; every tag name is a column (`tag:<name>`) unless hidden · `mnfst view hide keys workflow` removes a column and `view unhide` brings it back (the tag stays on its keys) · `view rename keys team Squad` changes a heading, not the tag · `view move keys cost --after key` (or `--before`, `--first`, `--last`) · `view reset keys` · the change shows in the dashboard for the whole workspace |
| Arrange an Overview page | pages: `overview` (global) and `key_overview` (the Overview of a key, one layout for every key) · `mnfst layout show overview` prints the blocks the page shows, in order, each with its `span` (its width in columns out of 12), and the hidden ones; blocks flow in reading order and wrap to the next line · `mnfst layout resize overview chart 8` changes a width (two blocks of 8 and 4 share a line) · `layout move overview keys --after stats` (or `--before`, `--first`, `--last`) · `layout hide overview providers` removes a block and `layout unhide` brings it back at its place · `layout reset overview` · a block is named by its id (`model_usage`) or its name · the change shows in the dashboard for the whole workspace |
| Check connections | `mnfst provider list [--agent X]` FIRST — the provider you need is often already connected. A connection is only usable if `cached_model_count` > 0; `is_active: true` with 0 models is hollow — run `mnfst provider refresh [<provider>]` (re-runs discovery tenant-wide, prints the new counts); still 0 means a bad credential, so reconnect, don't route on it |
| Connect provider | `mnfst provider connect xai --auth-type api_key --credential-env KEY [--agent X]` · with `--agent` a new connection is enabled on that agent only (an app's own key stays with its agent); without it, on every agent · `provider catalog` lists all 30+ with auth types · subscription auth opens a browser (impossible headless — reuse an existing subscription connection instead) · own gateway: `provider custom add --name gw --endpoint <url>` |
| Route | `mnfst agent configure X --models primary,fb1,fb2 --provider p [--auth-type a]` — first model is the route, the rest are fallbacks, which may come from another provider · `--connection <name>` applies to the models of the `--provider` you name · add `--tier deep` to upsert a custom tier callers select per-request with header `x-manifest-tier: deep` |
| Verify | `mnfst routing test X` — one real request through the platform's actual API surface; broken routes fail loudly. It writes real rows to the request log — count them in later audits |
| Connect a guardrail or a decision model | `mnfst guardrail catalog` lists the services, the settings each needs (`fields`) and whether it takes an API key (`apiKey`) · `mnfst guardrail connect presidio --name PII --setting baseUrl=http://localhost:5002` · a service that needs a key takes it from `--credential-env KEY` or `--credential-stdin`, never from an argument · `guardrail list` shows each connection with its `kind` (`guardrail` or `decision`) and `used_by` (the keys whose workflow calls it) · `guardrail test PII --text "..."` makes one real call (exit 1 when the check could not run) · `guardrail update PII --setting k=v` keeps the settings it does not name · `guardrail remove PII --yes` is refused while a saved workflow uses the connection |
| Workflow of a key | steps around the model call: guardrails, decision models, conditions · `mnfst workflow show X` prints `definition`, `enabled`, `issues` (what must be fixed before it can be switched on) and `updated_at` · edit the definition, then `mnfst workflow set X --file wf.json` (or `--file -` on stdin; the output of `workflow show` is accepted as is); a step names its connection by the `id` from `guardrail list` · `workflow test X --message "..." [--metadata k=v] [--header k=v] [--file draft.json]` runs the steps before the model for real, without the model (exit 1 when the workflow is broken) · `workflow enable X` / `workflow disable X` · `workflow runs X [--limit n]` or `workflow runs --request <id>` shows the path requests took |
| Answers held for a person | a workflow step that cannot tell holds the answer: the caller gets the step's message and the header `X-Manifest-Workflow-Review: <id>` · `mnfst review list --status pending [--agent X] [--limit n]` prints the reviews and `pending` (how many wait), never an answer · `mnfst review show <id>` prints one with the `text` of its answer · these are for a person to decide: run `mnfst review approve <id>` (the caller then reads the answer at `GET /v1/reviews/<id>` with its agent key) or `mnfst review reject <id> --yes` (the answer is deleted for good) only when the user asked for that decision on that answer · an answer nobody decided on in 7 days is deleted (`expired`) |
| Wire the app | deployed → `mnfst agent env X >> .env` (one .env per service — the lines always name `MANIFEST_AGENT_KEY`, so appending two agents to one file silently keeps only the loader's winner; for several agents in one process use `mnfst run --agent X --env ROLE_KEY -- <cmd>`) |
| Observe | `mnfst requests get --agent X [--status failed] [--tag project=website]` — paginated; pass `next_cursor` back for the next page; each `--tag` keeps the requests that carry it; the same name twice matches either value |

Namespace = scope: `provider *` acts tenant-wide, `agent *` acts on one agent, `routing *` holds readouts and custom-tier lifecycle.

## Gotchas `--help` cannot tell you

| Symptom | Reality |
|---|---|
| Proxy returns HTTP 200 but the "answer" starts with `[🦚 Manifest M###]` | An error wearing an assistant costume — check the content, not the status. `routing test` unmasks these automatically |
| `cost: "0.000000"` on subscription-auth traffic | Flat-rate subscription: per-request cost is genuinely zero, not broken billing |
| `agent configure`'s echo differs from later reads | Mutation bodies echo raw API rows — the canonical readback is `routing status <agent>` |
| "Which requests used a fallback or Auto-fix?" | Those fields are trimmed from default output — `requests get --full` |
| 401s missing from the request log | Rejected-auth attempts are never recorded (no tenant to attribute them to); a leaked key's blast radius cannot be proven from the log |
| `MANIFEST_AGENT_URL` | Already ends in `/v1` — append `/chat/completions` directly |
| Model prices needed before any agent exists | `mnfst model prices [--provider <p>]` — install-wide, no agent needed (`models <agent>` is the per-agent routable set) |
| Auditing escalation traffic by `routing_tier` | Custom-tier requests log `routing_tier: "standard"` — the tier identity lives in `header_tier_name` |
| Route resolves but requests fail on one connection | A connection can be `is_active: false` while a sibling auth-type works — pass `--auth-type` explicitly when a provider has several connections, and `--connection <name>` when one auth type has several |
| `--label is now --connection.` on stderr | `--label` on provider commands (and `--key-label` on `agent configure`) is the former name of `--connection`; it still works. On `agent create` and `agent update`, use `--tag name=value` to tag a key |
| Every command answers `Invalid API key — Run mnfst login` under env auth | Not always an auth problem: a wrong `MANIFEST_URL` (dead or different install) answers exactly like a bad key. Run `mnfst doctor` — it checks config, host, credential, connections and agents in that order, so it separates "host is dead" from "key is wrong for this host" — and never tells you to re-login on an env key |
| Need a different reasoning effort, temperature, or other model param without editing the app | `mnfst routing params get X [--tier t] [--model m]` lists what the routed model accepts and what is saved; `mnfst routing params set X [--tier t] [--model m] --set reasoning.effort=high [--unset temperature]` saves it. Saved params **override** what the app sends, per tier and per model (a fallback keeps its own), but only on requests Manifest routes: `model: "auto"` or a matching custom-tier header. A request naming a concrete model skips them |
| A request answers `M205`, or `X-Manifest-Workflow-Outcome: review` | The workflow of the key stopped it, or held the answer for a person: `mnfst workflow runs --request <id>` shows the step and its verdict. A held answer is in `mnfst review list --status pending`. A workflow that is switched on but cannot run stops every request of the key: `workflow show X` lists the `issues` or the `problem`, `workflow disable X` serves requests as before |
| `workflow set` answers 409 | Someone saved the workflow between the read and the write of the command. Run `workflow show` again and apply the change to what it prints |
| `review approve` or `review reject` answers 409 | The answer is no longer waiting: someone decided already, or it expired. `mnfst review show <id>` prints its status |
| `agent configure` / `routing custom create` reject a model as undiscovered | Both validate against the agent's *discovered* models, and a connection with `cached_model_count: 0` contributes none: run `mnfst provider refresh` (stale or empty catalog), or pass `--force` — the backend still routes uncatalogued models through provider-qualified passthrough |

## Common mistakes

- Handing an app a raw provider key — it loses fallbacks, cost attribution, healing, and the log. Create an agent and use `agent env`.
- Verifying a route with hand-rolled `curl` — fake-200s read as success. Use `routing test`.
- Slurping the whole request log — pagination is one page per call by design; loop on `next_cursor`.

Also on the surface when needed: `mnfst doctor` (first stop when anything is wrong), `agent setup <name> [--reveal]` (setup block anytime; key masked unless revealed), `agent key path|show`, `agent provider enable|disable <agent> <provider>`, `agent rotate-key` (revocation is instant), `mnfst models <agent> --cost --capabilities`.
