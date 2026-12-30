import {
  GUARDRAIL_PROVIDER_BY_ID,
  WORKFLOW_DEFAULT_GUARD_MESSAGE,
  WORKFLOW_PLACEHOLDER_TAGS,
  WORKFLOW_UNREAD_FILES_MESSAGE,
  createValueFinder,
  maskSpans,
  redactSpans,
  type GuardrailCheckResult,
  type GuardrailEntity,
  type KnownValue,
  type MaskVault,
  type SensitiveFinder,
  type WorkflowGuardNode,
  type WorkflowGuardrailRef,
  type WorkflowPlaceholderTag,
  type WorkflowTraceDetail,
} from 'manifest-shared';
import { isTransientReason } from '../../guardrails/guardrail-check.types';
import { lastUserText, latestTexts } from './workflow-body-text';
import {
  failureReason,
  withTimeout,
  type GuardrailQuestion,
  type StepOutcome,
  type WorkflowGuardrailCheck,
  type WorkflowInput,
} from './workflow-steps';

/** Counts what a finder sees in the texts: the total, and a line like `EMAIL 2, IBAN 1`. */
export function tally(texts: string[], find: SensitiveFinder): { found: number; types: string } {
  const counts = new Map<WorkflowPlaceholderTag, number>();
  let found = 0;
  for (const text of texts) {
    for (const span of find(text)) {
      counts.set(span.tag, (counts.get(span.tag) ?? 0) + 1);
      found += 1;
    }
  }
  const types = [...counts].map(([tag, count]) => `${tag} ${count}`).join(', ');
  return { found, types };
}

/** A Guardrail step whose guardrail has been picked. */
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

/**
 * A guardrail that could not answer: the step stops the request, or lets it
 * through. Only a failure that passes by itself (a service away, slow or busy)
 * lets a request through: a caller must not be able to cause the failure that
 * skips the check, with a text too long or one the service refuses.
 */
function unreachable(node: ConnectedGuardNode, detail: WorkflowTraceDetail): StepOutcome {
  const passing = typeof detail.failed === 'string' && isTransientReason(detail.failed);
  if (node.guardrail.onError === 'continue' && passing) return { output: 'next', detail };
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
 * mask or remove them.
 */
export async function runConnectedGuard(
  node: ConnectedGuardNode,
  input: WorkflowInput,
  vault: MaskVault,
  check: WorkflowGuardrailCheck,
): Promise<StepOutcome> {
  const all = input.texts.read();
  const read = node.reads === 'latest' ? latestTexts(all) : all;
  const texts = read.map((entry) => entry.text);
  const roles = read.map((entry) => entry.role);
  const files = input.texts.files(node.reads === 'latest');
  if (files > 0 && node.files === 'block') {
    // Stopped before the guardrail is called: what it cannot read, it cannot clear.
    const detail = {
      action: node.action,
      guardrail: node.guardrail.provider,
      files,
      blocked: true,
    };
    return { output: null, blocked: WORKFLOW_UNREAD_FILES_MESSAGE, detail };
  }
  const asked = await ask(node, { texts, roles, phase: 'request' }, check);
  const { result } = asked;
  // The trace says what the guardrail was not shown.
  const detail: WorkflowTraceDetail = files > 0 ? { ...asked.detail, files } : asked.detail;
  if (!result) return unreachable(node, detail);

  if (!returnsEntities(node))
    return result.flagged ? stop(node, detail) : { output: 'next', detail };

  const known = knownValues(result.entities);
  const find = createValueFinder(known);
  const { found, types } = tally(texts, find);
  const counted: WorkflowTraceDetail = { ...detail, flagged: found > 0, found, types };
  // Values the guardrail names but that are nowhere in the texts cannot be hidden.
  if (found === 0 && known.length > 0) return unreachable(node, { ...detail, failed: 'unlocated' });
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

/** A Guardrail step placed after the model: it reads the answer and can only stop it. */
export async function runGuardOnAnswer(
  connected: ConnectedGuardNode,
  answer: WorkflowAnswer,
  check: WorkflowGuardrailCheck,
): Promise<StepOutcome> {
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
  return flagged ? stop(connected, read) : { output: 'next', detail: read };
}

/** The last user message of a request, for the guardrails that run on its answer. */
export function answerContext(input: WorkflowInput): string {
  return lastUserText(input.texts.read());
}
