import {
  GUARDRAIL_PROVIDER_BY_ID,
  WORKFLOW_DEFAULT_GUARD_MESSAGE,
  WORKFLOW_PLACEHOLDER_TAGS,
  createSensitiveFinder,
  maskSpans,
  redactSpans,
  type GuardrailCheckResult,
  type GuardrailEntity,
  type KnownValue,
  type MaskVault,
  type WorkflowGuardNode,
  type WorkflowGuardrailRef,
  type WorkflowPlaceholderTag,
  type WorkflowTraceDetail,
} from 'manifest-shared';
import { lastUserText } from './workflow-body-text';
import { tally } from './workflow-guard';
import {
  failureReason,
  withTimeout,
  type GuardrailQuestion,
  type StepOutcome,
  type WorkflowGuardrailCheck,
  type WorkflowInput,
} from './workflow-steps';

/** A Guardrail step that calls a guardrail of the account's Guardrails page. */
export type ConnectedGuardNode = WorkflowGuardNode & { guardrail: WorkflowGuardrailRef };

/** Answer of a step whose guardrail could not be reached and is set to stop the request. */
export const GUARDRAIL_UNREACHABLE_MESSAGE =
  'This request could not be checked by a guardrail, so it was stopped. Try again in a moment.';

/** How the entity types of a guardrail (Presidio's names) read as placeholders. */
const TAG_BY_ENTITY: Record<string, WorkflowPlaceholderTag> = {
  PERSON: 'PERSON',
  EMAIL_ADDRESS: 'EMAIL',
  PHONE_NUMBER: 'PHONE',
  CREDIT_CARD: 'CARD',
  IBAN_CODE: 'IBAN',
  US_SSN: 'SSN',
  IP_ADDRESS: 'IP',
  LOCATION: 'LOCATION',
  ORGANIZATION: 'ORG',
};
/** Found by a guardrail but left in place: masking them breaks most requests. */
const IGNORED_ENTITIES = new Set(['DATE_TIME', 'URL']);
const ID_ENTITY_RE =
  /LICENSE|PASSPORT|BANK|ITIN|NHS|NIF|NIE|PESEL|AADHAAR|PAN|ABN|ACN|TFN|MEDICARE/;
const MAX_CATEGORIES = 8;
/** A placeholder of an earlier step, which a guardrail may read as a name, brackets or not. */
const PLACEHOLDER_RE = new RegExp(`\\[?(?:${WORKFLOW_PLACEHOLDER_TAGS.join('|')})_\\d{1,4}\\]?`);

function tagOf(type: string): WorkflowPlaceholderTag {
  const known = TAG_BY_ENTITY[type];
  if (known) return known;
  return ID_ENTITY_RE.test(type) ? 'ID' : 'DATA';
}

/** The values worth hiding. A placeholder is not one: masked again, it could not be restored. */
function knownValues(entities: GuardrailEntity[]): KnownValue[] {
  return entities
    .filter((entity) => !IGNORED_ENTITIES.has(entity.type))
    .flatMap(({ type, value }) =>
      value.split(PLACEHOLDER_RE).map((part) => ({ tag: tagOf(type), value: part })),
    )
    .filter((known) => known.value.trim().length > 1);
}

function returnsEntities(node: ConnectedGuardNode): boolean {
  return GUARDRAIL_PROVIDER_BY_ID[node.guardrail.provider].returns === 'entities';
}

interface Asked {
  result: GuardrailCheckResult | null;
  detail: WorkflowTraceDetail;
}

async function ask(
  node: ConnectedGuardNode,
  question: GuardrailQuestion,
  check: WorkflowGuardrailCheck,
): Promise<Asked> {
  const ref = node.guardrail;
  const base: WorkflowTraceDetail = { action: node.action, guardrail: ref.provider };
  try {
    const result = await withTimeout(check(ref, question), ref.timeoutMs);
    const categories = result.categories.slice(0, MAX_CATEGORIES).join(', ');
    return { result, detail: { ...base, flagged: result.flagged, categories } };
  } catch (error) {
    return { result: null, detail: { ...base, failed: failureReason(error) } };
  }
}

/** A guardrail that could not answer: the step stops the request, or lets it through. */
function unreachable(node: ConnectedGuardNode, detail: WorkflowTraceDetail): StepOutcome {
  if (node.guardrail.onError === 'continue') return { output: 'next', detail };
  return {
    output: null,
    blocked: GUARDRAIL_UNREACHABLE_MESSAGE,
    detail: { ...detail, blocked: true },
  };
}

function stop(node: WorkflowGuardNode, detail: WorkflowTraceDetail): StepOutcome {
  return {
    output: null,
    blocked: node.message || WORKFLOW_DEFAULT_GUARD_MESSAGE,
    detail: { ...detail, blocked: true },
  };
}

/**
 * A connected guardrail on the request. One that gives a verdict stops the
 * request it flags. One that returns the values it found (Presidio) can also
 * mask or remove them, like the built-in patterns.
 */
export async function runConnectedGuard(
  node: ConnectedGuardNode,
  input: WorkflowInput,
  vault: MaskVault,
  check: WorkflowGuardrailCheck,
): Promise<StepOutcome> {
  const texts = input.texts.read().map((entry) => entry.text);
  const { result, detail } = await ask(node, { texts, phase: 'request' }, check);
  if (!result) return unreachable(node, detail);

  if (!returnsEntities(node))
    return result.flagged ? stop(node, detail) : { output: 'next', detail };

  const find = createSensitiveFinder({ detectors: [], known: knownValues(result.entities) });
  const { found, types } = tally(texts, find);
  const counted: WorkflowTraceDetail = { ...detail, flagged: found > 0, found, types };
  if (found === 0) return { output: 'next', detail: counted };
  if (node.action === 'block') return stop(node, counted);
  input.texts.rewrite((text) => {
    const spans = find(text);
    return node.action === 'mask' ? maskSpans(text, spans, vault) : redactSpans(text, spans);
  });
  return { output: 'next', detail: counted };
}

/** The answer of the model, as the guardrails placed after it read it. */
export interface WorkflowAnswer {
  text: string;
  /** The last thing the user wrote, which model guardrails read as context. */
  userText: string;
}

/**
 * A Guardrail step placed after the model: it reads the answer and can only
 * stop it. With no connected guardrail, the built-in patterns and the step's
 * own words are looked for.
 */
export async function runGuardOnAnswer(
  node: WorkflowGuardNode,
  answer: WorkflowAnswer,
  check: WorkflowGuardrailCheck,
): Promise<StepOutcome> {
  if (!node.guardrail) {
    const known: KnownValue[] = node.terms.map((value) => ({ tag: 'NAME', value }));
    const find = createSensitiveFinder({ detectors: node.detectors, known });
    const { found, types } = tally([answer.text], find);
    const detail: WorkflowTraceDetail = { action: 'block', found, types };
    return found > 0 ? stop(node, detail) : { output: 'next', detail };
  }
  const connected = node as ConnectedGuardNode;
  const question: GuardrailQuestion = {
    texts: [answer.text],
    phase: 'response',
    userText: answer.userText,
  };
  const { result, detail } = await ask(connected, question, check);
  if (!result) return unreachable(connected, detail);
  // Dates, links and placeholders do not stop an answer, as they do not stop a request.
  const flagged = returnsEntities(connected)
    ? knownValues(result.entities).length > 0
    : result.flagged;
  const read: WorkflowTraceDetail = { ...detail, flagged };
  return flagged ? stop(node, read) : { output: 'next', detail: read };
}

/** The last user message of a request, for the guardrails that run on its answer. */
export function answerContext(input: WorkflowInput): string {
  return lastUserText(input.texts.read());
}
