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

| Task                             | Command                                               |
| -------------------------------- | ----------------------------------------------------- |
| Check your connection            | `mnfst doctor`                                        |
| List available agent platforms   | `mnfst agent platforms`                               |
| List connectable providers       | `mnfst provider catalog`                              |
| Review an agent's routing        | `mnfst routing status my-app`                         |
| Read or set model params         | `mnfst routing params get my-app`                     |
| Read recent requests             | `mnfst requests get --agent my-app --range 7d`        |
| Read the requests of one tag     | `mnfst requests get --tag project=website --range 7d` |
| Get new models now (self-hosted) | `mnfst catalog refresh`                               |
| See all commands and options     | `mnfst --help`                                        |

## Tags

A key carries tags, `name: value` pairs such as `project: weflayr`. Set them when you create a key, change them later, and list the ones your workspace uses:

```bash
mnfst agent create --name website-bot --tag project=weflayr --tag team=growth
mnfst agent update website-bot --tag client=acme        # add or change one tag
mnfst agent update website-bot --unset-tag team         # remove one tag
mnfst agent models get website-bot                      # the models the key may use
mnfst agent models set website-bot --models gpt-5       # only these; or --add, --remove, --all
# A change that leaves a route without its model is refused with the uses (409).
# Add --replace-with <store id> (or none) to replace them, or --no-replacement to leave them.
mnfst agent list                                          # tags_display is the TAGS column
mnfst tags list                                         # every name, its values, how many keys carry each
mnfst requests get --tag project=weflayr --tag project=acme   # either project
```

`--tag` and `--unset-tag` repeat, once per tag; a name uses lowercase letters, digits, `-` and `_`. A value is stored in one spelling (Unicode NFC, spaces folded, trimmed); a value with an invisible character, or a value of `.` or `..`, is refused. One call removes at most 20 tags with `--unset-tag`. When `agent update` also changes `--name`, `--category` or `--platform`, the tags and the other fields apply in one write: a refused rename leaves the tags as they were. Every request of a key carries the key's tags, so the key alone decides which tag budgets its traffic counts against. On `requests get`, a name given twice matches either value and different names must all match.

### Store

The store is every model Manifest can serve, one line per model whoever serves it. It is the list of the Models page:

```bash
mnfst store list --search "opus 5"                 # by name, maker or provider
mnfst store list --active                          # the models the account uses
mnfst store list --feature tools --feature vision  # both features
mnfst store list --provider openrouter --max-input-price 1
mnfst store show anthropic/claude-opus-5-5         # who serves it, at what price, through which connections
mnfst store keys anthropic/claude-opus-5-5         # which keys can use it, and where each one does
mnfst models replace openai/gpt-4o --dry-run        # what would take its place, key by key
mnfst models replace openai/gpt-4o --with openai/gpt-5 --except website-bot > replaced.json
mnfst models undo-replace replaced.json             # puts it back, unless a key changed since
mnfst provider models get openai                   # the models of a connection, and which ones you use
mnfst provider models set openai --add gpt-5       # or --models <a,b> for these and no other, --all for every model
mnfst provider models set openai --remove gpt-4o --replace-with openai/gpt-5  # a route uses gpt-4o: replace it in the same change
mnfst provider disconnect openai --connection Work --yes  # erases its key, keeps its history; --replace-with or --no-replacement when a route uses it
```

Prices are dollars per million tokens. Filters add up; a name given twice matches either value, except `--feature`, which asks for all of them.

### Columns of the dashboard lists

The Keys list and the Requests log show one column per tag name, and one for the key's platform, unless the workspace hid it. The Models page (`models`) has its own columns and no tag column. `mnfst view` reads and changes those columns, for the whole workspace:

```bash
mnfst view show keys                          # the columns shown, in order, and the hidden ones
mnfst view hide keys workflow                 # a tag name, a column id (tag:workflow, cost) or a heading
mnfst view unhide keys workflow
mnfst view rename keys team Squad             # the heading only; no heading restores the default one
mnfst view move requests team --after status  # or --before <column>, --first, --last
mnfst view reset keys                         # back to every tag name shown
mnfst view hide models features               # the Models page: model, provider, payment, price, usage, context, features, action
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

The pages are `overview` (the global Overview), `key_overview` (the Overview of a key: one layout for every key) and `model_overview` (the Usage tab of a model: one layout for every model). A hidden block keeps its place and its width, and every block has a narrowest width: a refused resize says which.

## Provider connection names

When a provider has several connections, `--connection <name>` picks one on `mnfst provider connect`, `disconnect` and `refresh`, on `mnfst agent provider enable` and `disable`, and on `mnfst agent configure`. The former flags `--label` and `--key-label` still work and print one line on stderr, such as `--label is now --connection.`

Most commands write JSON to stdout for scripts and coding agents. `mnfst agent env` and `mnfst skill show` write text. `mnfst routing test` sends a real provider request, which may incur provider charges. Destructive commands require `--yes`.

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
