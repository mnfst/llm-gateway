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
| Arrange a dashboard list | `mnfst view show keys` (or `requests`, or `models` for the Models page, which has no tag column) prints the columns the list shows and the hidden ones; every tag name is a column (`tag:<name>`) unless hidden · `mnfst view hide keys workflow` removes a column and `view unhide` brings it back (the tag stays on its keys) · `view rename keys team Squad` changes a heading, not the tag · `view move keys cost --after key` (or `--before`, `--first`, `--last`) · `view reset keys` · the change shows in the dashboard for the whole workspace |
| Arrange an Overview page | pages: `overview` (global), `key_overview` (the Overview of a key, one layout for every key) and `model_overview` (the Usage tab of a model, one layout for every model) · `mnfst layout show overview` prints the blocks the page shows, in order, each with its `span` (its width in columns out of 12), and the hidden ones; blocks flow in reading order and wrap to the next line · `mnfst layout resize overview chart 8` changes a width (two blocks of 8 and 4 share a line) · `layout move overview keys --after stats` (or `--before`, `--first`, `--last`) · `layout hide overview providers` removes a block and `layout unhide` brings it back at its place · `layout reset overview` · a block is named by its id (`model_usage`) or its name · the change shows in the dashboard for the whole workspace |
| Find a model | `mnfst store list --search "opus 5" [--active] [--provider <p>] [--feature tools] [--max-input-price 1]` lists every model Manifest can serve, one line per model whoever serves it; `active: true` means the account uses it; prices are dollars per million tokens · `mnfst store keys anthropic/claude-opus-5-5` lists which keys can use it and where each one does · `mnfst store show anthropic/claude-opus-5-5` shows who serves it, at what price, and through which connections |
| Check connections | `mnfst provider list [--agent X]` FIRST — the provider you need is often already connected. A connection is only usable if `cached_model_count` > 0; `is_active: true` with 0 models is hollow — run `mnfst provider refresh [<provider>]` (re-runs discovery tenant-wide, prints the new counts); still 0 means a bad credential, so reconnect, don't route on it |
| Choose the models of a connection | `mnfst provider models get openai` lists them with `active` and `is_new` · `mnfst provider models set openai --add gpt-5 --remove gpt-4o` changes some · `--models a,b` uses these and no other · `--all` uses every model, future ones included · `provider connect … --models a,b` chooses while connecting · a change that leaves a route without its model fails with the uses: add `--replace-with <store id>` (or `none`) to replace them in the same change, or `--no-replacement` to leave them |
| Replace a model | `mnfst models replace openai/gpt-4o --dry-run` lists each use (route, fallback, custom tier, requests that name it) and the model each key would get: an active model it may use that does as much, the closest price first · run it again without `--dry-run` once the person agrees · `--with <maker/model>` or `--with none` picks for every key, `--agent X` / `--except X` narrows · all or nothing · save the output: `mnfst models undo-replace <file>` puts it back |
| Limit the models of an agent | `mnfst agent models get X` shows `allowed` (null: every active model, future ones included), `routed` (what its routing uses) and the models to choose from · `mnfst agent models set X --models a,b` allows these and no other · `--add` / `--remove` changes some · `--all` removes the limit · `--provider` and `--auth-type` narrow a model several connections serve · a request for another model gets M304 · a limit that takes a routed model away fails the same way: `--replace-with` or `--no-replacement` |
| Connect provider | `mnfst provider connect xai --auth-type api_key --credential-env KEY [--agent X]` · with `--agent` a new connection is enabled on that agent only (an app's own key stays with its agent); without it, on every agent · `provider catalog` lists all 30+ with auth types · subscription auth opens a browser (impossible headless — reuse an existing subscription connection instead) · own gateway: `provider custom add --name gw --endpoint <url>` |
| Remove a connection | `mnfst provider disconnect <provider> [--connection <name>] --yes` erases its key and keeps its history, the same for every kind of connection; a removal that leaves a route without its model fails with the uses: add `--replace-with <store id>` (or `none`) or `--no-replacement` · it is account-wide, `--agent` changes nothing |
| Route | `mnfst agent configure X --models primary,fb1,fb2 --provider p [--auth-type a]` — first model is the route, the rest are fallbacks, which may come from another provider · `--connection <name>` applies to the models of the `--provider` you name · add `--tier deep` to upsert a custom tier callers select per-request with header `x-manifest-tier: deep` |
| Verify | `mnfst routing test X` — one real request through the platform's actual API surface; broken routes fail loudly. It writes real rows to the request log — count them in later audits |
| Wire the app | deployed → `mnfst agent env X >> .env` (one .env per service — the lines always name `MANIFEST_AGENT_KEY`, so appending two agents to one file silently keeps only the loader's winner; for several agents in one process use `mnfst run --agent X --env ROLE_KEY -- <cmd>`) |
| Observe | `mnfst requests get --agent X [--status failed] [--tag project=website]` — paginated; pass `next_cursor` back for the next page; each `--tag` keeps the requests that carry it; the same name twice matches either value |

Namespace = scope: `provider *` acts tenant-wide, `agent *` acts on one agent, `routing *` holds readouts and custom-tier lifecycle.

## Gotchas `--help` cannot tell you

| Symptom | Reality |
|---|---|
| Proxy returns HTTP 200 but the "answer" starts with `[🦚 Manifest M###]` | An error wearing an assistant costume — check the content, not the status. `routing test` unmasks these automatically |
| `cost: null` on subscription or local traffic | Dollars only count API keys: a subscription and a local model are counted in tokens. On an API key, `null` means the price is unknown |
| `agent configure`'s echo differs from later reads | Mutation bodies echo raw API rows — the canonical readback is `routing status <agent>` |
| "Which requests used a fallback or Auto-fix?" | Those fields are trimmed from default output — `requests get --full` |
| 401s missing from the request log | Rejected-auth attempts are never recorded (no tenant to attribute them to); a leaked key's blast radius cannot be proven from the log |
| `MANIFEST_AGENT_URL` | Already ends in `/v1` — append `/chat/completions` directly |
| A model or provider published today is missing (self-hosted) | The install checks Manifest's model catalog every 5 minutes; `mnfst catalog refresh` checks now (`catalog status` shows the version held). Cloud answers 404: it picks the update up on its own |
| Model prices needed before any agent exists | `mnfst model prices [--provider <p>]` — install-wide, no agent needed (`models <agent>` is the per-agent routable set) |
| Auditing escalation traffic by `routing_tier` | Custom-tier requests log `routing_tier: "standard"` — the tier identity lives in `header_tier_name` |
| Route resolves but requests fail on one connection | A connection can be `is_active: false` while a sibling auth-type works — pass `--auth-type` explicitly when a provider has several connections, and `--connection <name>` when one auth type has several |
| `--label is now --connection.` on stderr | `--label` on provider commands (and `--key-label` on `agent configure`) is the former name of `--connection`; it still works. On `agent create` and `agent update`, use `--tag name=value` to tag a key |
| Every command answers `Invalid API key — Run mnfst login` under env auth | Not always an auth problem: a wrong `MANIFEST_URL` (dead or different install) answers exactly like a bad key. Run `mnfst doctor` — it checks config, host, credential, connections and agents in that order, so it separates "host is dead" from "key is wrong for this host" — and never tells you to re-login on an env key |
| Need a different reasoning effort, temperature, or other model param without editing the app | `mnfst routing params get X [--tier t] [--model m]` lists what the routed model accepts and what is saved; `mnfst routing params set X [--tier t] [--model m] --set reasoning.effort=high [--unset temperature]` saves it. Saved params **override** what the app sends, per tier and per model (a fallback keeps its own), but only on requests Manifest routes: `model: "auto"` or a matching custom-tier header. A request naming a concrete model skips them |
| `agent configure` / `routing custom create` reject a model as undiscovered | Both validate against the agent's *discovered* models, and a connection with `cached_model_count: 0` contributes none: run `mnfst provider refresh` (stale or empty catalog), or pass `--force` — the backend still routes uncatalogued models through provider-qualified passthrough |

## Common mistakes

- Handing an app a raw provider key — it loses fallbacks, cost attribution, healing, and the log. Create an agent and use `agent env`.
- Verifying a route with hand-rolled `curl` — fake-200s read as success. Use `routing test`.
- Slurping the whole request log — pagination is one page per call by design; loop on `next_cursor`.

Also on the surface when needed: `mnfst doctor` (first stop when anything is wrong), `agent setup <name> [--reveal]` (setup block anytime; key masked unless revealed), `agent key path|show`, `agent provider enable|disable <agent> <provider>`, `agent rotate-key` (revocation is instant), `mnfst models <agent> --cost --capabilities`.
