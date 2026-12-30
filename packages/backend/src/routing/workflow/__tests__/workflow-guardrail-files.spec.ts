import {
  createGuardNode,
  createMaskVault,
  WORKFLOW_UNREAD_FILES_MESSAGE,
  type WorkflowGuardNode,
} from 'manifest-shared';
import { runConnectedGuard, type ConnectedGuardNode } from '../workflow-guardrail';
import { WorkflowRequestTexts } from '../workflow-request-texts';
import type { WorkflowInput } from '../workflow-steps';

const image = { type: 'image_url', image_url: { url: 'https://x/a.png' } };
const guard = (over: Partial<WorkflowGuardNode> = {}): ConnectedGuardNode => ({
  ...createGuardNode('g'),
  action: 'block',
  message: 'Refused.',
  ...over,
  guardrail: { id: 'conn-1', provider: 'llama_guard', timeoutMs: 1000, onError: 'block' },
});
const clean = { flagged: false, categories: [], entities: [] };

/** A guardrail reads text: what a step does with a request that carries an image or a file. */
describe('runConnectedGuard on a request with files', () => {
  const check = jest.fn();
  const inputOf = (messages: unknown[]): WorkflowInput => ({
    metadata: {},
    headers: {},
    tags: {},
    texts: new WorkflowRequestTexts({ messages }, undefined, 'chat_completions'),
  });
  const withImage = () =>
    inputOf([{ role: 'user', content: [{ type: 'text', text: 'what is this?' }, image] }]);
  const run = (node: ConnectedGuardNode, input: WorkflowInput) =>
    runConnectedGuard(node, input, createMaskVault(), check);

  beforeEach(() => {
    jest.resetAllMocks();
    check.mockResolvedValue(clean);
  });

  // Good test: what the guardrail cannot read, it cannot clear; the step set to block lets none through.
  it('stops the request before the guardrail is called, when set to block', async () => {
    const outcome = await run(guard({ files: 'block' }), withImage());
    expect(check).not.toHaveBeenCalled();
    expect(outcome).toEqual({
      output: null,
      blocked: WORKFLOW_UNREAD_FILES_MESSAGE,
      detail: { action: 'block', guardrail: 'llama_guard', files: 1, blocked: true },
    });
  });

  it.each([['pass' as const], [undefined]])(
    'checks the text and says in the trace what was not shown, when set to %s',
    async (files) => {
      const outcome = await run(guard({ files }), withImage());
      expect(check).toHaveBeenCalledTimes(1);
      expect(check.mock.calls[0][1]).toMatchObject({ texts: ['what is this?'] });
      expect(outcome.output).toBe('next');
      expect(outcome.detail).toMatchObject({ guardrail: 'llama_guard', files: 1 });
    },
  );

  it('lets a request of text only through a step set to block, with no count in the trace', async () => {
    const outcome = await run(
      guard({ files: 'block' }),
      inputOf([{ role: 'user', content: 'hi' }]),
    );
    expect(check).toHaveBeenCalledTimes(1);
    expect(outcome.output).toBe('next');
    expect(outcome.detail).not.toHaveProperty('files');
  });

  // Good test: a step that reads the latest message is not stopped by an image of an earlier turn.
  it('looks only at what it reads: the latest message, or the whole conversation', async () => {
    const earlier = () =>
      inputOf([
        { role: 'user', content: [{ type: 'text', text: 'look' }, image] },
        { role: 'assistant', content: 'a cat' },
        { role: 'user', content: 'thanks' },
      ]);
    const latest = await run(guard({ files: 'block', reads: 'latest' }), earlier());
    expect(latest.output).toBe('next');
    expect(latest.detail).not.toHaveProperty('files');
    const whole = await run(guard({ files: 'block', reads: 'conversation' }), earlier());
    expect(whole.blocked).toBe(WORKFLOW_UNREAD_FILES_MESSAGE);
    expect(whole.detail).toMatchObject({ files: 1 });
  });

  it('keeps the count in the trace of a check that failed', async () => {
    check.mockRejectedValue(new Error('down'));
    const outcome = await run(guard(), withImage());
    expect(outcome.output).toBeNull();
    expect(outcome.detail).toMatchObject({ files: 1, blocked: true });
  });
});
