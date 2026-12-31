import * as readline from 'readline';
import { Writable } from 'stream';
import { CliIo } from './context';
import { CliError } from './errors';
import { VERSION } from './version';
import { defaultOpenBrowser } from './oauth-login';
import * as auth from './commands/auth';
import * as agent from './commands/agent';
import * as agentModels from './commands/agent-models';
import * as provider from './commands/provider';
import * as tags from './commands/tags';
import * as view from './commands/view';
import * as layout from './commands/layout';
import * as providerModels from './commands/provider-models';
import * as customProvider from './commands/custom-provider';
import * as routing from './commands/routing';
import { routingTest } from './commands/routing-test';
import * as runCommand from './commands/run';
import { reportUsage, urlFlagOf } from './telemetry';
import * as models from './commands/models';
import * as modelReplace from './commands/model-replace';
import * as configure from './commands/configure';
import * as requests from './commands/requests';
import * as doctorCommand from './commands/doctor';
import * as modelPrices from './commands/model-prices';
import * as store from './commands/store';
import * as catalog from './commands/catalog';
import * as skill from './commands/skill';
import { CATEGORY_CATALOG } from './provider-catalog.gen';

type Handler = (io: CliIo, argv: string[]) => Promise<number | void>;

/**
 * Command registry keyed by the longest verb path. Dispatch tries the
 * 3-word key, then 2-word, then 1-word.
 */
export const COMMANDS: Record<string, Handler> = {
  login: auth.login,
  logout: auth.logout,
  'auth status': auth.authStatus,
  whoami: auth.whoami,
  'config path': auth.configPath,

  'agent list': agent.agentList,
  'agent platforms': agent.agentPlatforms,
  'agent create': agent.agentCreate,
  'agent env': agent.agentEnv,
  'agent provider enable': provider.agentProviderEnable,
  'agent provider disable': provider.agentProviderDisable,
  'agent setup': agent.agentSetup,
  'agent key path': agent.agentKeyPathCmd,
  'agent key show': agent.agentKeyShow,
  'agent configure': configure.agentConfigure,
  'agent get': agent.agentGet,
  'agent update': agent.agentUpdate,
  'agent models get': agentModels.agentModelsGet,
  'agent models set': agentModels.agentModelsSet,
  'agent delete': agent.agentDelete,
  'agent rotate-key': agent.agentRotateKey,

  'tags list': tags.tagsList,

  'view show': view.viewShow,
  'view hide': view.viewHide,
  'view unhide': view.viewUnhide,
  'view rename': view.viewRename,
  'view move': view.viewMove,
  'view reset': view.viewReset,

  'layout show': layout.layoutShow,
  'layout hide': layout.layoutHide,
  'layout unhide': layout.layoutUnhide,
  'layout move': layout.layoutMove,
  'layout resize': layout.layoutResize,
  'layout reset': layout.layoutReset,

  'provider list': provider.providerList,
  'provider catalog': provider.providerCatalog,
  'provider connect': provider.providerConnect,
  'provider custom add': customProvider.providerCustom.add,
  'provider custom list': customProvider.providerCustom.list,
  'provider custom remove': customProvider.providerCustom.remove,
  'provider disconnect': provider.providerDisconnect,
  'provider refresh': provider.providerRefresh,
  'provider models get': providerModels.providerModelsGet,
  'provider models set': providerModels.providerModelsSet,

  'routing status': routing.routingStatus,
  'routing test': routingTest,
  'routing fallbacks get': routing.routingFallbacksGet,
  'routing fallbacks clear': routing.routingFallbacksClear,
  'routing custom list': routing.routingCustom.list,
  'routing custom create': routing.routingCustom.create,
  'routing custom delete': routing.routingCustom.delete,
  'routing autofix get': routing.routingAutofix.get,
  'routing autofix set': routing.routingAutofix.set,
  'routing recording get': routing.routingRecording.get,
  'routing recording set': routing.routingRecording.set,
  'routing params get': routing.routingParams.get,
  'routing params set': routing.routingParams.set,

  'requests get': requests.requestsGet,

  run: runCommand.runCmd,

  models: models.modelsList,
  'models replace': modelReplace.modelsReplace,
  'models undo-replace': modelReplace.modelsUndoReplace,
  'model prices': modelPrices.modelPrices,
  'catalog status': catalog.catalogStatus,
  'catalog refresh': catalog.catalogRefresh,

  'store list': store.storeList,
  'store show': store.storeShow,
  'store keys': store.storeKeys,

  doctor: doctorCommand.doctor,

  'skill show': skill.skillShow,
  'skill install': skill.skillInstall,
  skill: skill.skillShow,
};

export const USAGE = `mnfst ${VERSION} — Manifest management CLI (JSON output, agent-first)
${skill.SKILL_NUDGE}

Auth
  mnfst login [--token-stdin | --token-env <name>] [--url <base>]   (no flags: browser login)
  mnfst logout [--url <base>]
  mnfst auth status | mnfst whoami | mnfst config path

Diagnostics
  mnfst doctor [--url <base>]                          (config, host, credential, connections, agents — run this first when something is wrong)

Agents
  mnfst agent list [--include-playground]              (tags_display is the TAGS column: "project: x, team: y")
  mnfst agent platforms
  mnfst agent create --name <name> [--platform <p>] [--category <${CATEGORY_CATALOG.join('|')}>] [--tag <name=value> ...] [--key-file <path>] [--if-absent]
  mnfst agent configure <name> --models <primary,fb1,fb2> --provider <p> [--auth-type <a>] [--connection <c>] [--tier <custom>] [--autofix true|false] [--recording true|false] [--force]
    (--models is the full chain: first = route, rest = fallbacks, one entry clears fallbacks;
     default route unless --tier names a custom tier, upserted on "x-manifest-tier: <name>";
     models are checked against the agent's discovered set — --force writes them anyway)
  mnfst agent env <name> [--export]                     (dotenv/shell lines: KEY + URL; append to .env or eval)
  mnfst agent setup <name> [--reveal]                   (platform setup instructions, same content as the dashboard)
  mnfst agent provider enable <name> <provider> [--auth-type <a>] [--connection <c>]
  mnfst agent provider disable <name> <provider> [--auth-type <a>] [--connection <c>] --yes
  mnfst agent key path <name> | mnfst agent key show <name> [--raw]
  mnfst agent models get <name>
    (the only models the key may use, the ones its routing uses, and the ones to choose from)
  mnfst agent models set <name> --models <a,b> | --all | [--add <a,b>] [--remove <a,b>] [--provider <p>] [--auth-type <a>] [--replace-with <id>|none] [--no-replacement]
    (--models allows these and no other; --all removes the limit; a request for another model gets M304)
  mnfst agent get <name> | mnfst agent update <name> [--name|--category|--platform] [--tag <name=value> ...] [--unset-tag <name> ...]
    (--tag adds or changes one tag, --unset-tag removes one (20 --unset-tag at most per call); with --name,
     --category or --platform everything applies in one write, or nothing does; every request of the key
     carries its tags)
  mnfst agent delete <name> --yes
  mnfst agent rotate-key <name> --yes [--key-file <path>]

Tags
  mnfst tags list                                    (every tag name of the workspace, its values, how many keys carry each)

Dashboard list columns
  mnfst view show <keys|requests|models>               (the columns a list shows, in order, and the hidden ones; every tag name is a column)
  mnfst view hide <list> <column> | mnfst view unhide <list> <column>
    (<column> is an id from view show, such as tag:team or cost, a tag name, or a heading;
     hiding a tag column leaves the tag on its keys)
  mnfst view rename <list> <column> [<heading>]        (no heading restores the default one; the tag keeps its name)
  mnfst view move <list> <column> --before <column> | --after <column> | --first | --last
  mnfst view reset <list>                              (back to the default columns)

Dashboard page layout
  mnfst layout show <overview|key_overview|model_overview>  (key_overview: the Overview of a key, one layout for every key; model_overview: the Usage tab of a model, one layout for every model; the blocks a page shows, in order, each with its width out of 12 columns, and the hidden ones)
  mnfst layout hide <page> <block> | mnfst layout unhide <page> <block>
    (<block> is an id from layout show, such as chart or model_usage, or a block name;
     a hidden block keeps its place and its width)
  mnfst layout move <page> <block> --before <block> | --after <block> | --first | --last
  mnfst layout resize <page> <block> <span>            (the width in columns out of 12; blocks flow in reading order and wrap)
  mnfst layout reset <page>                            (back to the default layout)

Providers
  mnfst provider list [--agent <name>]                 (connections; --agent annotates enabled per agent)
  mnfst provider catalog                               (everything connectable: ids + auth types)
  mnfst provider connect <provider> [--credential-stdin | --credential-env <name>] [--agent <name>] [--connection <c>] [--region <r>] [--auth-type <a>] [--models <a,b>]
    (interactive terminals are prompted for the key, input hidden; a new connection is enabled on --agent (and the Playground) only,
     or on every agent when --agent is omitted; --models uses these models and no other, every model by default)
  mnfst provider refresh [<provider>] [--agent <name>] [--auth-type <a>] [--connection <c>]
    (re-runs model discovery tenant-wide and reports each connection's model count;
     the fix for a connection that is active with 0 cached models; --connection refreshes that one only)
  mnfst provider models get <provider> [--auth-type <a>] [--connection <c>]
    (the models of a connection: active ones, and the ones the provider added since you chose)
  mnfst provider models set <provider> --models <a,b> | --all | [--add <a,b>] [--remove <a,b>] [--auth-type <a>] [--connection <c>] [--replace-with <id>|none] [--no-replacement]
    (--models uses these and no other; --all uses every model, future ones included)
  mnfst provider disconnect <provider> --yes [--auth-type <a>] [--connection <c>] [--replace-with <id>|none] [--no-replacement]
    (erases the key and keeps its history; a route that used it is refused unless replaced)
    (--connection names one connection of a provider; --label, and --key-label on agent configure,
     still work as its former names)
  mnfst provider custom add --name <n> --endpoint <url> [--api openai|anthropic] [--credential-stdin|--credential-env <e>] [--agent <name>]
  mnfst provider custom list [--agent <name>]
  mnfst provider custom remove <name> --yes [--agent <name>]
    (custom providers are tenant-wide; --agent only picks which agent performs the discovery call)

Models
  mnfst models <agent> [--provider <p>] [--cost] [--capabilities]   (like /v1/models: bare ids; flags opt into metadata)
  mnfst model prices [--provider <p>]                  (install-wide price list — no agent needed)
  mnfst catalog status                                 (the model catalog version this install holds and when it last checked)
  mnfst catalog refresh                                (self-hosted: check for a new catalog version now instead of within 5 min)

Store (every model Manifest can serve, one line per model whoever serves it)
  mnfst store list [--search <text>] [--active] [--provider <p> ...] [--auth-type <a> ...] [--maker <m> ...] [--feature <reasoning|tools|vision|audio|video> ...] [--output <text|image|audio|video> ...] [--min-context <tokens>] [--max-input-price <usd>]
    (--active keeps the models the account uses; prices are dollars per million tokens)
  mnfst store show <maker/model>                       (one model: who serves it, at what price, through which connections)
  mnfst store keys <maker/model>                       (the keys that can use the model, and where each one does)
  mnfst models replace <maker/model> [--with <maker/model>|none] [--agent <name> ...] [--except <name> ...] [--dry-run]
    (every route, fallback and custom tier of the keys that use it, and the requests that name it;
     without --with each key takes the closest model it may use; all or nothing; the output holds an undo)
  mnfst models undo-replace <file>                     (puts back what a replacement changed, from its saved output)

Routing readouts + custom-tier lifecycle (route writes go through mnfst agent configure; params set writes model params)
  mnfst routing status <agent>
  mnfst routing test <agent> [prompt...] [--tier <t>] [--model <m>] [--as <platform>]
    (one real request through the surface the agent's platform uses — anthropic-family via /v1/messages)
  mnfst routing fallbacks get|clear <agent> [--yes]
  mnfst routing custom list <agent>
  mnfst routing custom create <agent> --name <n> --model <m> --provider <p> [--auth-type <a>] [--fallbacks <m1,m2>] [--header-key <k>] [--header-value <v>] [--force]
  mnfst routing custom delete <agent> <name> --yes
  mnfst routing autofix get <agent> | mnfst routing autofix set <agent> --enabled true|false
  mnfst routing recording get <agent> | mnfst routing recording set <agent> --enabled true|false
  mnfst routing params get <agent> [--tier <t>] [--model <m>]
  mnfst routing params set <agent> [--tier <t>] [--model <m>] [--set <path>=<value> ...] [--unset <path> ...]

Requests (paginated, mirrors the API: opaque cursor, one page per call)
  mnfst requests get [--agent <name>] [--range <r>] [--status <s>] [--provider <p>] [--origin <o>] [--tag <name=value> ...] [--limit <1-200>] [--cursor <c>] [--full]
    (--tag twice on one name matches either value; different names must all match)

Agent skill (this CLI ships the operating guide it wants an agent to read)
  mnfst skill show                                     (raw markdown on stdout, NOT JSON — like agent env)
  mnfst skill install [--agents-dir | --project]        (writes <dir>/mnfst-cli/SKILL.md; --agents-dir ~/.agents/skills,
                                                        --project ./.claude/skills; otherwise the detected agent
                                                        runtime's own skills dir, else ~/.claude/skills)

Run (key injection, 1Password-style)
  mnfst run --agent <name> [--env <VAR>] -- <command...>
    Runs the command with the agent's key injected as MANIFEST_AGENT_KEY (or <VAR>) plus
    MANIFEST_AGENT_URL (already ends in /v1 — append /chat/completions directly).
    The key never crosses stdout or your transcript.

Environment: MANIFEST_URL, MANIFEST_API_KEY (overrides stored login)
Telemetry: anonymous, batched — commands are spooled locally and sent once a day
in one request: a persistent anonymous install id (a random UUID stored at
~/.config/manifest/telemetry-id), command names, CLI version, ok, duration, os, and
whether the install targets Cloud or a self-hosted server (never the URL).
Never arguments, agent names, URLs, or keys.
Disable with MANIFEST_TELEMETRY_DISABLED=1. Details: packages/cli/README.md.
Credentials are stored per-host in ~/.config/manifest/config.json (mode 0600).`;

export function resolveCommand(
  argv: readonly string[],
): { handler: Handler; key: string; rest: string[] } | null {
  for (let words = Math.min(3, argv.length); words >= 1; words--) {
    const key = argv.slice(0, words).join(' ');
    // hasOwnProperty guard: `key in COMMANDS` would also match prototype
    // members like "toString".
    const handler = Object.prototype.hasOwnProperty.call(COMMANDS, key) ? COMMANDS[key] : undefined;
    if (handler) return { handler, key, rest: argv.slice(words) };
  }
  return null;
}

export async function run(io: CliIo, argv: string[]): Promise<number> {
  if (argv.length === 0 || argv[0] === '--help' || argv[0] === 'help') {
    io.stdout(USAGE);
    return 0;
  }
  if (argv[0] === '--version') {
    io.stdout(JSON.stringify({ version: VERSION }));
    return 0;
  }
  const resolved = resolveCommand(argv);
  if (!resolved) {
    io.stdout(
      JSON.stringify(
        {
          error: 'unknown_command',
          message: `Unknown command: ${argv.join(' ')}`,
          hint: 'Run mnfst --help',
        },
        null,
        2,
      ),
    );
    return 1;
  }
  const started = Date.now();
  // Only the host class is derived from the flag, never the URL (see telemetry.ts).
  const flagUrl = urlFlagOf(resolved.rest);
  try {
    const code = await resolved.handler(io, resolved.rest);
    const ok = (code ?? 0) === 0;
    await reportUsage(io, resolved.key, ok, Date.now() - started, flagUrl);
    // Only after a success: a failing command's stderr belongs to the failure.
    if (ok) skill.maybeNudgeSkill(io, resolved.key);
    return code ?? 0;
  } catch (error) {
    await reportUsage(io, resolved.key, false, Date.now() - started, flagUrl);
    if (error instanceof CliError) {
      io.stdout(JSON.stringify(error.toJSON(), null, 2));
      return 1;
    }
    io.stdout(
      JSON.stringify(
        {
          error: 'internal_error',
          message: error instanceof Error ? error.message : String(error),
          hint: 'This is a mnfst CLI bug — please report it',
        },
        null,
        2,
      ),
    );
    return 1;
  }
}

/**
 * Entry point used by bin/mnfst.js — pure process wiring, excluded from
 * coverage like the backend's main.ts.
 */
/* istanbul ignore next */
export async function main(argv: string[]): Promise<number> {
  const io: CliIo = {
    env: process.env,
    fetchImpl: fetch,
    stdout: (line) => process.stdout.write(line + '\n'),
    stderr: (line) => process.stderr.write(line + '\n'),
    readStdin: async () => {
      const chunks: Buffer[] = [];
      for await (const chunk of process.stdin) {
        chunks.push(Buffer.from(chunk));
      }
      return Buffer.concat(chunks).toString('utf8');
    },
    isTTY: Boolean(process.stderr.isTTY),
    openBrowser: defaultOpenBrowser,
    readLine: (promptText) =>
      new Promise((resolve) => {
        const rl = readline.createInterface({ input: process.stdin, output: process.stderr });
        rl.question(promptText, (answer) => {
          rl.close();
          resolve(answer);
        });
      }),
    readSecret: (promptText) =>
      new Promise((resolve) => {
        process.stderr.write(promptText);
        const muted = new Writable({ write: (_c, _e, cb) => cb() });
        const rl = readline.createInterface({
          input: process.stdin,
          output: muted,
          terminal: true,
        });
        rl.question('', (answer) => {
          rl.close();
          process.stderr.write('\n');
          resolve(answer);
        });
      }),
  };
  return run(io, argv);
}
