# Manifest CLI

`mnfst` manages Manifest from your terminal. Use it to create agents, connect AI providers, configure model routing, and inspect requests. The dashboard calls agents **Keys**; CLI commands use `agent`.

The npm package is `manifest`. The command it installs is `mnfst`. Node.js 20 or later is required.

The package was called `mnfst-gateway-cli` before. That name still gets every release, so an existing install keeps working and updating; new installs should use `manifest`.

## Install

```bash
npm install -g manifest
mnfst --help
```

To run it without a global install:

```bash
npx manifest --help
```

## Quick start

Sign in to the hosted Manifest, then create an agent and connect a provider:

```bash
mnfst login
mnfst agent create --name my-app --platform openai-sdk
mnfst provider connect openai --agent my-app --credential-env OPENAI_API_KEY
mnfst models my-app --provider openai
mnfst agent configure my-app --models gpt-4o-mini --provider openai
mnfst routing status my-app
mnfst agent setup my-app
```

Set `OPENAI_API_KEY` in your environment before connecting the provider. Choose a model shown by `mnfst models` if `gpt-4o-mini` is unavailable to your account. `mnfst agent setup` returns wiring instructions with the agent key masked.

For a self-hosted Manifest, pass its URL when you sign in:

```bash
mnfst login --url https://gateway.example.com
```

The CLI uses that server for later commands. You can select another server with `--url` or `MANIFEST_URL`.

## Useful commands

| Task                           | Command                                                 |
| ------------------------------ | ------------------------------------------------------- |
| Check your connection          | `mnfst doctor`                                          |
| List available agent platforms | `mnfst agent platforms`                                 |
| List connectable providers     | `mnfst provider catalog`                                |
| Review an agent's routing      | `mnfst routing status my-app`                           |
| Read or set model params       | `mnfst routing params get my-app`                       |
| Read recent requests           | `mnfst requests get --agent my-app --range 7d`          |
| Read the requests of one tag | `mnfst requests get --tag project=website --range 7d` |
| Read the workflow of a key     | `mnfst workflow show my-app`                            |
| List connectable guardrails    | `mnfst guardrail catalog`                               |
| See all commands and options   | `mnfst --help`                                          |

## Tags

A key carries tags, `name: value` pairs such as `project: weflayr`. Set them when you create a key, change them later, and list the ones your workspace uses:

```bash
mnfst agent create --name website-bot --tag project=weflayr --tag team=growth
mnfst agent update website-bot --tag client=acme        # add or change one tag
mnfst agent update website-bot --unset-tag team         # remove one tag
mnfst agent list                                          # tags_display is the TAGS column
mnfst tags list                                         # every name, its values, how many keys carry each
mnfst requests get --tag project=weflayr --tag project=acme   # either project
```

`--tag` and `--unset-tag` repeat, once per tag; a name uses lowercase letters, digits, `-` and `_`. A value is stored in one spelling (Unicode NFC, spaces folded, trimmed); a value with an invisible character, or a value of `.` or `..`, is refused. One call removes at most 20 tags with `--unset-tag`. When `agent update` also changes `--name`, `--category` or `--platform`, the tags and the other fields apply in one write: a refused rename leaves the tags as they were. Every request of a key carries the key's tags, so the key alone decides which tag budgets its traffic counts against. On `requests get`, a name given twice matches either value and different names must all match.

### Columns of the dashboard lists

The Keys list and the Requests log show one column per tag name, and one for the key's platform, unless the workspace hid it. `mnfst view` reads and changes those columns, for the whole workspace:

```bash
mnfst view show keys                          # the columns shown, in order, and the hidden ones
mnfst view hide keys workflow                 # a tag name, a column id (tag:workflow, cost) or a heading
mnfst view unhide keys workflow
mnfst view rename keys team Squad             # the heading only; no heading restores the default one
mnfst view move requests team --after status  # or --before <column>, --first, --last
mnfst view reset keys                         # back to every tag name shown
```

Hiding or renaming a column never changes a tag: the tag stays on its keys under its name. A tag name that appears later gets its column by itself, also in a list that was already arranged.

### Layout of the Overview page

The Overview page is a grid of 12 columns. Its blocks flow in reading order, each as wide as its span, and wrap to the next line when the line is full. `mnfst layout` reads and changes that layout, for the whole workspace:

```bash
mnfst layout show overview                        # the blocks shown, in order, with their width, and the hidden ones
mnfst layout hide overview providers              # a block id (model_usage) or a block name ("Model usage")
mnfst layout unhide overview providers
mnfst layout resize overview chart 8              # the width in columns out of 12
mnfst layout move overview keys --after stats     # or --before <block>, --first, --last
mnfst layout reset overview                       # back to the default layout
```

The pages are `overview` (the global Overview) and `key_overview` (the Overview of a key: one layout for every key). A hidden block keeps its place and its width, and every block has a narrowest width: a refused resize says which.

## Workflows, guardrails and decision models

A key can have a workflow: steps that run before and after its model call. It is what the key's Routing tab shows in the dashboard. An If step sends a request down the first of its branches whose rule holds (on a header, the request's metadata or a tag of the key), a Model step answers with the key's default route or one of its custom tiers, and a step calls a guardrail (it checks a text, then masks, removes or blocks) or a decision model (it answers a typed question, and the workflow branches on the answer). Guardrails and decision models are services of the market that the account connects once, then uses in the workflow of any key.

```bash
mnfst guardrail catalog                           # every service, the settings it needs, whether it takes an API key
mnfst guardrail connect presidio --name PII --setting baseUrl=http://localhost:5002
mnfst guardrail connect lakera_guard --name Lakera --credential-env LAKERA_API_KEY
mnfst guardrail list                              # connections, their kind, and the keys whose workflow uses each
mnfst guardrail test PII --text "Call me at 555 0100"   # one real call to the service
mnfst guardrail update PII --setting scoreThreshold=0.7 # the other settings are kept; --setting key= removes one
mnfst guardrail remove PII --yes                  # refused while a saved workflow uses it

mnfst workflow show my-app > workflow.json        # definition, saved, issues to fix before it can be saved
mnfst workflow test my-app --message "My email is ada@example.com" --metadata private=true --file workflow.json
mnfst workflow set my-app --file workflow.json    # a definition, or what show printed; "-" reads stdin; it runs from then on
mnfst workflow reset my-app --yes                 # removes the saved workflow: the key is served by its routing as before
mnfst workflow runs my-app --limit 10             # the path past requests took, step by step
mnfst workflow runs --request <request-id>        # the run of one request

mnfst review list --status pending                # the answers a step held for a person, and how many are waiting
mnfst review show <review-id>                     # one review with the text of the held answer
mnfst review approve <review-id>                  # releases the answer to the caller
mnfst review reject <review-id> --yes             # keeps it back: the answer is deleted for good
```

The API key of a service is never a command-line argument: pass `--credential-stdin` or `--credential-env <name>`, or type it at the prompt of an interactive terminal. It is stored encrypted and never printed back; a connection only says `has_api_key`. `--kind guardrail` or `--kind decision` narrows `guardrail list` and `guardrail catalog`.

A workflow has no on/off switch: a saved workflow applies to every request of the key. While a key has none (`saved: false`), it is served by its routing as it always was, and `workflow show` prints the workflow worked out from it: the default route, behind one If step with a branch per custom tier. `workflow set` reads the workflow just before it saves and sends its `updated_at`, so a workflow someone else saved in between is not overwritten: the save is refused (409). A definition with issues is refused too (400), with the first thing to fix. `workflow reset` removes the saved workflow and needs `--yes`, because its steps are gone for good.

In a definition, an If step (`type: "condition"`) has `rules`, each `{ id, label, source: "metadata" | "header" | "tag", key, operator: "equals" | "contains" | "exists", value }`. Its `outputs` name the next step per rule id, then `else` for a request no rule holds for; the rules are checked in order. A Model step (`type: "inference"`) has `source: "routing"` (the key's default route) or `source: "tier"` with `tier`, the id of a custom tier from `mnfst routing custom list`. A model, its fallbacks and its parameters are never written in the workflow: they belong to the route, set with `mnfst agent configure` and `mnfst routing`. In a saved workflow the If steps decide which tier answers: the header of a custom tier no longer selects it by itself.

`mnfst routing custom create` on a key with a saved workflow adds a branch for the new tier next to the default route, and is refused (409) when the workflow has no place for it; `routing custom delete` removes the branch with the tier.

`workflow test` and `guardrail test` call the connected services for real, which may incur their charges; `workflow test` does not call the model. `workflow test` exits 1 when the workflow is broken, `guardrail test` when the check could not run; a blocked or flagged text is a result and exits 0. A run holds counts and verdicts, never the text of a message.

When a step placed after the model cannot tell, it holds the answer for a person: the caller gets the step's message, with the id of the review in the `X-Manifest-Workflow-Review` header, and the answer waits, encrypted. `review list` prints the reviews (`--status`, `--agent <name>` and `--limit` narrow it) and `pending`, the number that wait; it never prints an answer. `review show` prints one review with the `text` of its answer. `review approve` releases it: the caller then reads it at `GET /v1/reviews/<review-id>` with the same agent key. `review reject` keeps it back and needs `--yes`, because the answer is deleted at once. An answer nobody decided on within 7 days is deleted too (`expired`), and a review is kept 30 days. A second decision on the same review is refused (409).

## Provider connection names

When a provider has several connections, `--connection <name>` picks one on `mnfst provider connect`, `disconnect` and `refresh`, on `mnfst agent provider enable` and `disable`, and on `mnfst agent configure`. The former flags `--label` and `--key-label` still work and print one line on stderr, such as `--label is now --connection.`

Most commands write JSON to stdout for scripts and coding agents. `mnfst agent env` and `mnfst skill show` write text. `mnfst routing test` sends a real provider request, which may incur provider charges; `mnfst workflow test` and `mnfst guardrail test` call the connected guardrails and decision models for real. Destructive commands require `--yes`.

## Credentials

Browser login is the default. For a script, provide a management credential through standard input or an environment variable:

```bash
printf '%s' "$MY_KEY" | mnfst login --token-stdin
# or
mnfst login --token-env MY_KEY
```

The CLI stores login credentials for each Manifest host in `~/.config/manifest/config.json` with file mode `0600`. A stored credential is only sent to the host where it was saved. `MANIFEST_API_KEY` overrides the stored credential for the selected host.

An agent key is the `mnfst_` secret of an agent, shown as the Secret of a Key in the dashboard. Agent keys are separate from management credentials. The CLI stores a newly created agent key in its local keystore and does not print it in `mnfst agent setup` unless you pass `--reveal`. Commands that use an agent key check it with the gateway first, so a key rotated elsewhere is refreshed. If it cannot be checked (the gateway is down, or your login has expired), the stored copy is used, with a warning. Use `mnfst agent env my-app` to get the key and URL for your application; its output contains the key, so handle it as a secret.

## Usage telemetry

The CLI records usage telemetry by default. It batches events locally and normally sends one request per install per day. The payload contains a random, persistent install ID; CLI version; operating system; Cloud or self-hosted target; and each command's name, result, duration, and minute-level time. It may include the detected coding-agent runtime. It does not include command arguments, agent or provider names, gateway URLs, prompts, or credentials.

Set `MANIFEST_TELEMETRY_DISABLED=1` to opt out. Telemetry files are stored beside the CLI config. You can set `MANIFEST_CLI_TELEMETRY_ENDPOINT` to send usage data to your own endpoint.

## Documentation

See the [CLI documentation](https://manifest.build/docs/cli/) for more examples and the [GitHub repository](https://github.com/mnfst/manifest) for source and issues.
