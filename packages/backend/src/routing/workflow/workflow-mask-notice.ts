import type { ProxyApiMode } from '../proxy/proxy-types';

type Json = Record<string, unknown>;

/**
 * Told to the model when a request carries placeholders. Without it a model
 * often takes `[PERSON_1]` for a blank left in a template and refuses to work
 * with it, or asks for the real value.
 */
const PLACEHOLDERS =
  'Privacy note: some values in this conversation were replaced by placeholders such as ' +
  '[EMAIL_1] or [PERSON_1]. Each placeholder stands for one real value that you cannot see. ' +
  'Work with the placeholders as if they were the values and write them exactly as given';

/** When a Restore step follows the model. */
export const MASK_NOTICE =
  `${PLACEHOLDERS}: they are replaced by the real values before the user reads your answer. ` +
  'Do not mention this note.';

/** When nothing puts the values back: the caller reads the placeholders. */
export const MASK_NOTICE_KEPT = `${PLACEHOLDERS}. Do not ask for the real values.`;

function withNotice(existing: unknown, notice: string): string {
  return typeof existing === 'string' && existing.trim() ? `${existing}\n\n${notice}` : notice;
}

function addToChatMessages(body: Json, notice: string): void {
  const messages = Array.isArray(body.messages) ? (body.messages as Json[]) : [];
  const first = messages[0];
  const isInstruction = first?.role === 'system' || first?.role === 'developer';
  if (isInstruction && typeof first.content === 'string') {
    body.messages = [
      { ...first, content: withNotice(first.content, notice) },
      ...messages.slice(1),
    ];
    return;
  }
  if (isInstruction && Array.isArray(first.content)) {
    const content = [...(first.content as unknown[]), { type: 'text', text: notice }];
    body.messages = [{ ...first, content }, ...messages.slice(1)];
    return;
  }
  // A conversation that gives its instructions as `developer` gets the note the same way.
  const role = messages.some((message) => message?.role === 'developer') ? 'developer' : 'system';
  body.messages = [{ role, content: notice }, ...messages];
}

/**
 * Adds the note to the instructions of a request, in the format of its API.
 * Changes `body` in place: pass the copy the workflow already made.
 */
export function addMaskNotice(body: Json, apiMode: ProxyApiMode, restored = true): void {
  const notice = restored ? MASK_NOTICE : MASK_NOTICE_KEPT;
  if (apiMode === 'messages') {
    body.system = Array.isArray(body.system)
      ? [...body.system, { type: 'text', text: notice }]
      : withNotice(body.system, notice);
    return;
  }
  if (apiMode === 'responses') {
    body.instructions = withNotice(body.instructions, notice);
    return;
  }
  addToChatMessages(body, notice);
}
