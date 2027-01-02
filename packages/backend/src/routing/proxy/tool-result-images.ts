import { isObjectRecord } from './chatgpt-helpers';
import { OpenAIMessage } from './proxy-types';
import { flushToolImages } from './responses-adapter';

const IMAGE_PLACEHOLDER = '[image attached below]';

function isImagePart(part: unknown): part is Record<string, unknown> {
  if (!isObjectRecord(part)) return false;
  if (part.type !== 'image_url' && part.type !== 'input_image') return false;
  const url = isObjectRecord(part.image_url) ? part.image_url.url : part.image_url;
  return typeof url === 'string' && url !== '';
}

function withoutImages(
  message: OpenAIMessage,
  pendingToolImages: Record<string, unknown>[],
): OpenAIMessage {
  if (!Array.isArray(message.content) || !message.content.some(isImagePart)) return message;

  const content = message.content.map((part: unknown, index, parts: unknown[]) => {
    if (!isImagePart(part)) return part;
    pendingToolImages.push(part);
    // Adapters concatenate text parts, so keep the placeholder on its own line.
    const before = index > 0 ? '\n' : '';
    const after = index < parts.length - 1 && !isImagePart(parts[index + 1]) ? '\n' : '';
    return { type: 'text', text: `${before}${IMAGE_PLACEHOLDER}${after}` };
  });
  return { ...message, content };
}

/**
 * Gemini and Responses tool results are converted to text, which loses an
 * image in a Chat Completions tool message or sends it as base64 text. Move
 * the images to a user message after the tool results, as the `/v1/messages`
 * and `/v1/responses` adapters do.
 */
export function moveToolResultImages(messages: OpenAIMessage[]): OpenAIMessage[] {
  const result: OpenAIMessage[] = [];
  const pendingToolImages: Record<string, unknown>[] = [];

  for (const message of messages) {
    if (message.role === 'tool' || message.role === 'function') {
      result.push(withoutImages(message, pendingToolImages));
      continue;
    }
    // System messages leave the turn list, so they must not split a run of tool results.
    if (message.role !== 'system' && message.role !== 'developer') {
      flushToolImages(result, pendingToolImages);
    }
    result.push(message);
  }
  flushToolImages(result, pendingToolImages);
  return result;
}
