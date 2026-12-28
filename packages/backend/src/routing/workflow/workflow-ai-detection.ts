import type { KnownValue, WorkflowAiEntityKind, WorkflowPlaceholderTag } from 'manifest-shared';

/**
 * Detection of what a pattern cannot find (names of people, organizations,
 * addresses) by a model the operator chose and trusts: the text is sent to
 * it, so it should be a local model or a provider that keeps nothing.
 *
 * The model only lists values. Masking is then done by the gateway on the
 * exact text: a value the model made up, that is not written in the request,
 * is dropped.
 */
const KIND_LABELS: Record<WorkflowAiEntityKind, string> = {
  person: 'full or partial names of people',
  organization: 'names of companies and organizations',
  address: 'postal addresses',
};

const KIND_TAGS: Record<WorkflowAiEntityKind, WorkflowPlaceholderTag> = {
  person: 'PERSON',
  organization: 'ORG',
  address: 'ADDRESS',
};

export const DETECTION_MAX_VALUES = 200;
const VALUE_MAX_CHARS = 160;

export function buildDetectionRequest(
  model: string,
  kinds: readonly WorkflowAiEntityKind[],
  document: string,
): Record<string, unknown> {
  const wanted = kinds.map((kind) => `- "${kind}": ${KIND_LABELS[kind]}`).join('\n');
  const system = [
    'You find sensitive values in a document so they can be hidden.',
    'List every value of these kinds that is written in the document:',
    wanted,
    'Copy each value exactly as it is written. List nothing else, and never explain.',
    'Reply with JSON only, in this shape: {"values":[{"kind":"person","text":"Jane Doe"}]}',
    'When the document has none, reply {"values":[]}.',
  ].join('\n');
  return {
    model,
    messages: [
      { role: 'system', content: system },
      { role: 'user', content: `<document>\n${document}\n</document>` },
    ],
    max_tokens: 1200,
    temperature: 0,
    stream: false,
  };
}

function answerText(json: unknown): string {
  const choices = (json as { choices?: unknown } | null)?.choices;
  const first = Array.isArray(choices) ? (choices[0] as { message?: { content?: unknown } }) : null;
  const content = first?.message?.content;
  if (typeof content !== 'string') throw new Error('unreadable');
  return content;
}

/** The JSON object of an answer, with or without a code fence or a sentence around it. */
function parseAnswer(text: string): unknown {
  const start = text.indexOf('{');
  const end = text.lastIndexOf('}');
  if (start === -1 || end <= start) throw new Error('unreadable');
  try {
    return JSON.parse(text.slice(start, end + 1));
  } catch {
    throw new Error('unreadable');
  }
}

/** Each way a value is written in the document, whatever its case and the spaces between its words. */
function spellingsOf(value: string, document: string): string[] {
  const words = value.split(/\s+/).map((word) => word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
  return document.match(new RegExp(words.join('\\s+'), 'giu')) ?? [];
}

/**
 * The values a detection answer lists, of the kinds asked for, as they are
 * written in the document. Throws `unreadable` when the answer is not the JSON asked for.
 */
export function readDetectionResponse(
  json: unknown,
  kinds: readonly WorkflowAiEntityKind[],
  document: string,
): KnownValue[] {
  const values = (parseAnswer(answerText(json)) as { values?: unknown }).values;
  if (!Array.isArray(values)) throw new Error('unreadable');
  const seen = new Set<string>();
  const found: KnownValue[] = [];
  for (const entry of values.slice(0, DETECTION_MAX_VALUES)) {
    const { kind, text } = (entry ?? {}) as { kind?: unknown; text?: unknown };
    if (typeof text !== 'string' || !kinds.includes(kind as WorkflowAiEntityKind)) continue;
    const value = text.trim();
    if (value.length < 2 || value.length > VALUE_MAX_CHARS) continue;
    for (const spelling of spellingsOf(value, document)) {
      const key = spelling.toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      found.push({ tag: KIND_TAGS[kind as WorkflowAiEntityKind], value: spelling });
    }
  }
  return found;
}
