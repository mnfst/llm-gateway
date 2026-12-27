import { mergeAnthropicBeta } from './anthropic-beta';

/**
 * Recent Claude models tie each signed `thinking` block to the `system` prompt,
 * `tools` and messages that came before it. When one of those changes, the API
 * answers 400 "The block is bound to a different conversation", and the same
 * request can never succeed. Anthropic and AWS document one recovery: resend
 * once asking the API to drop the outdated blocks, then keep asking for the
 * rest of that conversation.
 *
 * https://platform.claude.com/docs/en/build-with-claude/preserved-thinking/fix-bound-to-a-different-conversation
 */
export const THINKING_BINDING_BETA = 'thinking-binding-controls-2026-08-01';

/** The one part of the message Anthropic documents as stable; the rest can change. */
const BINDING_ERROR = 'bound to a different conversation';

const TTL_MS = 30 * 60 * 1000;
export const MAX_CONVERSATIONS = 10_000;

type Body = Record<string, unknown>;

function isRecord(value: unknown): value is Body {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}

function isThinkingBlock(block: unknown): boolean {
  return isRecord(block) && (block.type === 'thinking' || block.type === 'redacted_thinking');
}

function hasThinkingBlocks(message: unknown): message is Body & { content: unknown[] } {
  return (
    isRecord(message) && Array.isArray(message.content) && message.content.some(isThinkingBlock)
  );
}

/** Whether the provider rejected the request because of an outdated thinking block. */
export async function isThinkingBindingError(response: Response): Promise<boolean> {
  if (response.status !== 400) return false;
  const text = await response
    .clone()
    .text()
    .catch(() => '');
  return text.includes(BINDING_ERROR);
}

/**
 * The same request without its outdated thinking blocks, or null when there is
 * nothing to change: no thinking in the history, or a caller that chose the
 * behavior itself.
 *
 * `drop_block` keeps the blocks that are still valid, but it only works with
 * adaptive thinking, which is also what these models do when `thinking` is
 * omitted. With thinking off, every block is removed instead.
 */
export function dropOutdatedThinking(body: Body): Body | null {
  const { messages, thinking } = body;
  if (!Array.isArray(messages) || !messages.some(hasThinkingBlocks)) return null;

  if (thinking === undefined || thinking === null) {
    return withDropBlock(body, { type: 'adaptive' });
  }
  if (isRecord(thinking) && thinking.type === 'adaptive') {
    const binding = thinking.block_binding;
    // `mismatch_behavior` is a deprecated alias the API still accepts.
    if (isRecord(binding) && (binding.prefix_mismatch_behavior ?? binding.mismatch_behavior)) {
      return null;
    }
    return withDropBlock(body, thinking);
  }
  return {
    ...body,
    messages: messages.flatMap((message) => {
      if (!hasThinkingBlocks(message)) return [message];
      const content = message.content.filter((block) => !isThinkingBlock(block));
      return content.length > 0 ? [{ ...message, content }] : [];
    }),
  };
}

function withDropBlock(body: Body, thinking: Body): Body {
  return {
    ...body,
    thinking: { ...thinking, block_binding: { prefix_mismatch_behavior: 'drop_block' } },
  };
}

/** `thinking.block_binding` is only legal with its beta flag, so the two travel together. */
export function withThinkingBindingBeta(
  headers: Record<string, string>,
  body: Body,
): Record<string, string> {
  if (!isRecord(body.thinking) || !isRecord(body.thinking.block_binding)) return headers;
  const merged = mergeAnthropicBeta(headers['anthropic-beta'], THINKING_BINDING_BETA) as string;
  return { ...headers, 'anthropic-beta': merged };
}

/**
 * Conversations that already hit the error. Their history keeps the outdated
 * blocks, so without this every later turn would pay for a rejected request.
 */
export class ThinkingBindingMemory {
  private readonly conversations = new Map<string, number>();

  has(key: string): boolean {
    const expiresAt = this.conversations.get(key);
    if (expiresAt === undefined) return false;
    this.conversations.delete(key);
    if (Date.now() > expiresAt) return false;
    this.remember(key);
    return true;
  }

  /** Entries stay ordered by last use, so the first one is always the oldest. */
  remember(key: string): void {
    this.conversations.delete(key);
    this.conversations.set(key, Date.now() + TTL_MS);
    if (this.conversations.size > MAX_CONVERSATIONS) {
      this.conversations.delete(this.conversations.keys().next().value as string);
    }
  }
}
