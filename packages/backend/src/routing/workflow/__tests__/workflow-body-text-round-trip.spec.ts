import { visitRequestTexts } from '../workflow-body-text';
import { failedWorkflow } from '../workflow-engine';
import { addMaskNotice, MASK_NOTICE, MASK_NOTICE_KEPT } from '../workflow-mask-notice';

type Json = Record<string, unknown>;

const mask = (text: string) => text.replace(/jane@acme\.com/g, '[EMAIL_1]');

describe('what a tool answered', () => {
  it('masks a value inside JSON text without breaking the JSON (chat)', () => {
    const body: Json = {
      messages: [{ role: 'tool', content: '{"body":"Hi\\njane@acme.com","n":4}' }],
    };
    visitRequestTexts(body, 'chat_completions', mask);
    const content = (body.messages as Json[])[0].content as string;
    expect(JSON.parse(content)).toEqual({ body: 'Hi\n[EMAIL_1]', n: 4 });
  });

  it('keeps plain text and a bare number as text', () => {
    const body: Json = {
      messages: [
        { role: 'tool', content: 'Sent to jane@acme.com' },
        { role: 'tool', content: '42' },
      ],
    };
    visitRequestTexts(body, 'chat_completions', mask);
    expect((body.messages as Json[]).map((m) => m.content)).toEqual(['Sent to [EMAIL_1]', '42']);
  });

  it('does not read JSON in what a user wrote', () => {
    const seen: string[] = [];
    const body: Json = { messages: [{ role: 'user', content: '{"a":"jane@acme.com"}' }] };
    visitRequestTexts(body, 'chat_completions', (text) => (seen.push(text), text));
    expect(seen).toEqual(['{"a":"jane@acme.com"}']);
  });

  it('masks JSON text in an Anthropic tool_result and a Responses output', () => {
    const json = '{"to":"jane@acme.com"}';
    const messages: Json = {
      messages: [
        {
          role: 'user',
          content: [{ type: 'tool_result', content: [{ type: 'text', text: json }] }],
        },
      ],
    };
    visitRequestTexts(messages, 'messages', mask);
    expect(JSON.stringify(messages)).toContain('[EMAIL_1]');
    expect(JSON.stringify(messages)).not.toContain('jane@acme.com');

    const responses: Json = { input: [{ type: 'function_call_output', output: json }] };
    visitRequestTexts(responses, 'responses', mask);
    expect((responses.input as Json[])[0].output).toBe('{"to":"[EMAIL_1]"}');
  });
});

describe('reasoning the caller sends back', () => {
  it('masks readable chat reasoning', () => {
    const body: Json = {
      messages: [
        {
          role: 'assistant',
          content: 'ok',
          reasoning_content: 'mail jane@acme.com',
          reasoning: 'jane@acme.com',
        },
      ],
    };
    visitRequestTexts(body, 'chat_completions', mask);
    const message = (body.messages as Json[])[0];
    expect(message.reasoning_content).toBe('mail [EMAIL_1]');
    expect(message.reasoning).toBe('[EMAIL_1]');
  });

  it('masks a readable Responses summary and leaves an encrypted item alone', () => {
    const summary = () => [{ type: 'summary_text', text: 'mail jane@acme.com' }, 'not a part'];
    const body: Json = {
      input: [
        { type: 'reasoning', summary: summary() },
        { type: 'reasoning', summary: summary(), encrypted_content: 'abc' },
        { type: 'reasoning' },
      ],
    };
    visitRequestTexts(body, 'responses', mask);
    const [plain, encrypted] = body.input as Json[];
    expect((plain.summary as Json[])[0].text).toBe('mail [EMAIL_1]');
    expect((encrypted.summary as Json[])[0].text).toBe('mail jane@acme.com');
  });
});

describe('a workflow that cannot run', () => {
  it('ends as an error with nothing to restore', () => {
    const walk = failedWorkflow('Its saved steps can no longer be read.');
    expect(walk.result.outcome).toBe('error');
    expect(walk.result.error).toBe('Its saved steps can no longer be read.');
    expect(walk.result.steps).toEqual([]);
    expect(walk.after).toEqual([]);
    expect(walk.vault.byPlaceholder.size).toBe(0);
  });
});

describe('the note about placeholders without a Restore step', () => {
  it('does not promise that the values come back', () => {
    const body: Json = { messages: [{ role: 'user', content: 'hi' }] };
    addMaskNotice(body, 'chat_completions', false);
    expect((body.messages as Json[])[0]).toEqual({ role: 'system', content: MASK_NOTICE_KEPT });
    expect(MASK_NOTICE_KEPT).not.toContain('replaced by the real values');
    expect(MASK_NOTICE).toContain('replaced by the real values');
  });
});
