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

Sign in to your Manifest, then create an agent and connect a provider:

```bash
mnfst login --url http://localhost:2099
mnfst agent create --name my-app --platform openai-sdk
mnfst provider connect openai --agent my-app --credential-env OPENAI_API_KEY
mnfst models my-app --provider openai
mnfst agent configure my-app --models gpt-4o-mini --provider openai
mnfst routing status my-app
mnfst agent setup my-app
```

Set `OPENAI_API_KEY` in your environment before connecting the provider. Choose a model shown by `mnfst models` if `gpt-4o-mini` is unavailable to your account. `mnfst agent setup` returns wiring instructions with the agent key masked.

`--url` is the address of your Manifest: `http://localhost:2099` for a Docker install on this machine, or the URL of your server. The CLI uses that server for later commands. You can select another server with `--url` or `MANIFEST_URL`.

Without `--url` or `MANIFEST_URL`, `mnfst login` signs in to the server of your last login, or to the Manifest on this machine (`http://localhost:2099`) if you never logged in. Manifest Cloud is closed to new accounts; an existing account signs in with `mnfst login --url https://app.manifest.build`.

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

## MCP servers

Connect an MCP server once, then choose which agents get its tools. An agent's MCP client connects to `<your Manifest>/v1/mcp` with `Authorization: Bearer <agent key>` and sees each tool as `<prefix>_<tool>`.

```bash
mnfst mcp-server add --name DeepWiki --endpoint https://mcp.deepwiki.com/mcp
mnfst mcp-server add --name GitHub --endpoint https://mcp.example.com/mcp --credential-env GITHUB_TOKEN
mnfst mcp-server add --name Search --endpoint https://search.example.com/mcp --header-env X-Api-Key=SEARCH_KEY
mnfst mcp-server list                             # every server; --agent my-app says what that agent may use
mnfst mcp-server get deepwiki                     # one server with its tools
mnfst mcp-server enable deepwiki --agent my-app --tools ask_question,read_wiki_structure
mnfst mcp-server enable deepwiki --agent my-app --all-tools
mnfst mcp-server disable deepwiki --agent my-app
mnfst mcp-server refresh github                   # read the tools again, which also tests the connection
mnfst mcp-server update github --credential-stdin # also --name, --endpoint, --slug, --header-env, --no-credentials
mnfst mcp-server delete github --yes
mnfst mcp-server calls --agent my-app --status failed
```

A server is named by its id or its prefix (`slug`). A new server is off for every agent. A server that does not answer is saved all the same, with the reason in `last_error`. `--credential-stdin` and `--credential-env` give a bearer token, and `--header-env <header>=<variable>` reads a header's value from an environment variable: secrets are never arguments, and no command prints them back. Values in the query of a server's URL print as `hidden`.

`enable` without `--tools` or `--all-tools` keeps the tools the agent had, which is every tool the first time. `--all-tools` includes the ones the server adds later. `calls` prints one page of the log, newest first; pass `next_cursor` to `--cursor` for the next one. Arguments and results of calls are not kept.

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
