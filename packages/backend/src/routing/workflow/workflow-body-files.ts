import type { ProxyApiMode } from '../proxy/proxy-types';
import { isObject, type Json } from './workflow-json-text';

/** Parts a guardrail cannot read: it is given text only. */
const FILE_PART_TYPES = new Set([
  'image',
  'image_url',
  'input_image',
  'input_audio',
  'audio',
  'video',
  'video_url',
  'input_video',
  'file',
  'input_file',
  'container_upload',
]);

/** How deep a message is searched: far below any real one, so a crafted body cannot stall the walk. */
const MAX_DEPTH = 16;

/** Anthropic: a document given as text is read like any text; one given as a file or a link is not. */
function isFilePart(part: Json): boolean {
  const type = String(part.type);
  if (FILE_PART_TYPES.has(type)) return true;
  if (type !== 'document' || !isObject(part.source)) return false;
  return part.source.type !== 'text' && part.source.type !== 'content';
}

function countIn(value: unknown, depth: number): number {
  if (depth > MAX_DEPTH) return 0;
  if (Array.isArray(value)) {
    let total = 0;
    for (const entry of value) total += countIn(entry, depth + 1);
    return total;
  }
  if (!isObject(value)) return 0;
  // What a file part holds (its data, its link) is the file itself.
  if (isFilePart(value)) return 1;
  let total = 0;
  for (const key of Object.keys(value)) total += countIn(value[key], depth + 1);
  return total;
}

/**
 * The images, sounds and files of a request: what a guardrail is not shown,
 * because it reads text. `fromMessage` leaves out the messages before it.
 */
export function countRequestFiles(body: Json, apiMode: ProxyApiMode, fromMessage = 0): number {
  const messages = apiMode === 'responses' ? body.input : body.messages;
  if (!Array.isArray(messages)) return 0;
  return countIn(messages.slice(Math.max(0, fromMessage)), 0);
}
