import { createGuardNode, createMaskVault, type GuardrailEntity } from 'manifest-shared';
import type { ProxyApiMode } from '../../proxy/proxy-types';
import { visitRequestTexts } from '../workflow-body-text';
import { WorkflowRequestTexts } from '../workflow-request-texts';
import { runConnectedGuard, type ConnectedGuardNode } from '../workflow-guardrail';
import { restoreJson } from '../workflow-response';

type Json = Record<string, unknown>;
type ToolCalls = { tool_calls: { function: { arguments: string } }[] };

const chatBody = (args: string): Json => ({
  messages: [{ role: 'assistant', tool_calls: [{ function: { arguments: args } }] }],
});
const argumentsOf = (body: Json) =>
  (body.messages as ToolCalls[])[0].tool_calls[0].function.arguments;

const node: ConnectedGuardNode = {
  ...createGuardNode('g'),
  guardrail: { id: 'conn-1', provider: 'presidio', timeoutMs: 1000, onError: 'block' },
};
const email = (value: string): GuardrailEntity => ({ type: 'EMAIL_ADDRESS', value });
const card: GuardrailEntity = { type: 'CREDIT_CARD', value: '4111111111111111' };

/** Masks in a body what the connected guardrail reports, and returns it with the vault. */
async function mask(
  body: Json,
  entities: GuardrailEntity[],
  mode: ProxyApiMode = 'chat_completions',
) {
  const vault = createMaskVault();
  const texts = new WorkflowRequestTexts(body, undefined, mode);
  const check = jest.fn().mockResolvedValue({ flagged: true, categories: [], entities });
  await runConnectedGuard(node, { metadata: {}, headers: {}, tags: {}, texts }, vault, check);
  return { vault, body: texts.body(), read: check.mock.calls[0][1].texts as string[] };
}

describe('tool call arguments', () => {
  it('masks the value and not the escape before it', async () => {
    const args = JSON.stringify({ body: 'Hi\njane@acme.com' });
    const { vault, body, read } = await mask(chatBody(args), [email('jane@acme.com')]);
    expect(read).toEqual(['body', 'Hi\njane@acme.com']);
    expect(argumentsOf(body)).toBe('{"body":"Hi\\n[EMAIL_1]"}');
    expect(vault.byPlaceholder.get('[EMAIL_1]')).toBe('jane@acme.com');
  });

  it('turns a masked number into a string, in JSON text and in a tool_use input', async () => {
    const chat = await mask(chatBody('{"card":4111111111111111}'), [card]);
    expect(argumentsOf(chat.body)).toBe('{"card":"[CARD_1]"}');
    const content = [{ type: 'tool_use', input: { card: 4111111111111111, n: 2 } }];
    const messages = [{ role: 'assistant', content }];
    const anthropic = await mask({ messages }, [card], 'messages');
    expect(anthropic.body).toEqual({
      messages: [
        { role: 'assistant', content: [{ type: 'tool_use', input: { card: '[CARD_1]', n: 2 } }] },
      ],
    });
  });

  it.each(['chat_completions', 'responses'] as const)(
    'brings a multi-line value back whole in %s',
    async (mode) => {
      const key = '-----BEGIN PRIVATE KEY-----\nab"c\n-----END PRIVATE KEY-----';
      const args = JSON.stringify({ key });
      const request =
        mode === 'responses'
          ? { input: [{ type: 'function_call', arguments: args }] }
          : chatBody(args);
      const { vault, body } = await mask(request, [{ type: 'PRIVATE_KEY', value: key }], mode);
      expect(JSON.stringify(body)).not.toContain('BEGIN PRIVATE');
      const answer = { arguments: '{"key":"[DATA_1]"}', text: '[DATA_1]' };
      restoreJson(answer, vault);
      expect(JSON.parse(answer.arguments)).toEqual({ key });
      expect(answer.text).toBe(key);
    },
  );

  it('keeps everything it does not change exactly as written', async () => {
    const args = '{ "id": 12345678901234567890, "f": 1.0, "u": "\\u00e9", "to": "a@b.co" }';
    const { body } = await mask(chatBody(args), [email('a@b.co')]);
    expect(argumentsOf(body)).toBe(args.replace('a@b.co', '[EMAIL_1]'));
  });

  it('visits values and keys at any depth, but no empty text, boolean or null', () => {
    const args = '{"k\\"ey" : ["a", {"b":"c:\\"d\\""}], "e":"", "n":-1.5e3, "t":true, "z":null}';
    const seen: string[] = [];
    visitRequestTexts(chatBody(args), 'chat_completions', (text) => {
      seen.push(text);
      return text;
    });
    expect(seen).toEqual(['k"ey', 'a', 'b', 'c:"d"', 'e', 'n', '-1.5e3', 't', 'z']);
  });

  // Good test: a caller can write a value in a key; it must be masked there too, and the
  // arguments must stay valid JSON.
  it('masks a value written as a key, in JSON text and in a tool_use input', async () => {
    const chat = await mask(chatBody('{"jane@acme.com" : {"seen":true}}'), [
      email('jane@acme.com'),
    ]);
    expect(argumentsOf(chat.body)).toBe('{"[EMAIL_1]" : {"seen":true}}');
    const content = [{ type: 'tool_use', input: { 'jane@acme.com': { seen: true } } }];
    const messages = [{ role: 'assistant', content }];
    const anthropic = await mask({ messages }, [email('jane@acme.com')], 'messages');
    expect(anthropic.body).toEqual({
      messages: [
        {
          role: 'assistant',
          content: [{ type: 'tool_use', input: { '[EMAIL_1]': { seen: true } } }],
        },
      ],
    });
  });

  it('visits arguments that are not valid JSON as raw text', async () => {
    const { body } = await mask(chatBody('{"to":"a@b.co"'), [email('a@b.co')]);
    expect(argumentsOf(body)).toBe('{"to":"[EMAIL_1]"');
  });

  it('reads very long arguments', async () => {
    const args = JSON.stringify({ file: 'line\n'.repeat(500_000), to: 'a@b.co' });
    const { body } = await mask(chatBody(args), [email('a@b.co')]);
    expect(argumentsOf(body).endsWith('"to":"[EMAIL_1]"}')).toBe(true);
  });
});
