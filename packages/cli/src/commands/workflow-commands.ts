import { CliIo } from '../context';
import * as guardrail from './guardrail';
import * as review from './review';
import * as workflow from './workflow';

type Handler = (io: CliIo, argv: string[]) => Promise<number | void>;

/** The `mnfst workflow`, `mnfst review` and `mnfst guardrail` commands, for the registry of index.ts. */
export const WORKFLOW_COMMANDS: Record<string, Handler> = {
  'workflow show': workflow.workflowShow,
  'workflow set': workflow.workflowSet,
  'workflow reset': workflow.workflowReset,
  'workflow test': workflow.workflowTest,
  'workflow runs': workflow.workflowRuns,

  'review list': review.reviewList,
  'review show': review.reviewShow,
  'review approve': review.reviewApprove,
  'review reject': review.reviewReject,

  'guardrail list': guardrail.guardrailList,
  'guardrail catalog': guardrail.guardrailCatalog,
  'guardrail connect': guardrail.guardrailConnect,
  'guardrail update': guardrail.guardrailUpdate,
  'guardrail remove': guardrail.guardrailRemove,
  'guardrail test': guardrail.guardrailTest,
};

/** Their section of `mnfst --help`. */
export const WORKFLOW_USAGE = `Workflow of a key (the steps of its Routing tab: conditions, guardrails and decision models around the model call; a saved workflow always runs)
  mnfst workflow show <agent>                          (definition, saved, issues to fix before it can be saved)
  mnfst workflow set <agent> --file <definition.json|->
    (a definition, or what workflow show printed; "-" reads stdin; refused with what to fix when it has issues,
     and when the workflow changed in between; a Model step uses the default route or a custom tier by its id)
  mnfst workflow reset <agent> --yes                   (removes the saved workflow: the key is served by its routing as before)
  mnfst workflow test <agent> --message <text> [--metadata <key=value> ...] [--header <key=value> ...] [--file <draft.json|->]
    (runs the steps before the model on the message; their guardrails and decision models are called for real,
     the model is not; --file tests a draft without saving it; exit 1 when the workflow is broken)
  mnfst workflow runs <agent> [--limit <1-50>] | mnfst workflow runs --request <request-id>
    (the path past requests took, step by step: counts and verdicts, never the text)

Answers held for a person (a workflow step could not tell: the caller got the step's message, the answer waits)
  mnfst review list [--status pending|approved|rejected|expired] [--agent <name>] [--limit <1-100>]
    (the reviews, the most recent first, and how many are waiting; never an answer itself)
  mnfst review show <review-id>                        (one review with the text of the held answer; text is null once it is deleted)
  mnfst review approve <review-id>                     (releases the answer: the caller reads it at GET /v1/reviews/<review-id> with its key)
  mnfst review reject <review-id> --yes                (keeps the answer back: it is deleted at once, for good)

Guardrails and decision models (the services workflow steps call)
  mnfst guardrail catalog [--kind guardrail|decision]  (everything connectable: ids, the settings each needs, whether it takes an API key)
  mnfst guardrail list [--kind guardrail|decision]     (connections, and the keys whose workflow uses each)
  mnfst guardrail connect <service> --name <name> [--setting <key=value> ...] [--credential-stdin | --credential-env <name>]
    (the API key is never an argument; interactive terminals are prompted for it when the service needs one)
  mnfst guardrail update <name-or-id> [--name <new>] [--setting <key=value> ...] [--credential-stdin | --credential-env <name>] [--remove-credential]
    (the settings that are not named are kept; --setting key= removes one)
  mnfst guardrail remove <name-or-id> --yes            (refused while a saved workflow uses the connection)
  mnfst guardrail test <name-or-id> --text <text> [--phase request|response] [--question <q>]
    (one real call to the service; --question is what a decision model is asked; exit 1 when the check could not run)`;
