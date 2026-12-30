import { WorkflowRequestTexts } from '../workflow-request-texts';

describe('WorkflowRequestTexts', () => {
  const body = () => ({ messages: [{ role: 'user', content: 'hi' }] });

  it('hands back the original body while nothing changed', () => {
    const original = body();
    const texts = new WorkflowRequestTexts(original, undefined, 'chat_completions');
    expect(texts.read()).toEqual([{ role: 'user', message: 0, text: 'hi' }]);
    expect(texts.changed()).toBe(false);
    expect(texts.body()).toBe(original);
    expect(texts.routingBody()).toBe(original);
  });

  it('changes a copy, shared by the provider and routing, and never the original', () => {
    const original = body();
    const texts = new WorkflowRequestTexts(original, original, 'chat_completions');
    texts.rewrite((text) => `${text}!`);
    texts.rewrite((text) => `${text}?`);
    expect(texts.changed()).toBe(true);
    expect(texts.body()).toEqual({ messages: [{ role: 'user', content: 'hi!?' }] });
    expect(texts.routingBody()).toBe(texts.body());
    expect(original).toEqual(body());
  });

  it('changes a separate routing body as well', () => {
    const routing = { messages: [{ role: 'user', content: 'routed' }] };
    const texts = new WorkflowRequestTexts(body(), routing, 'chat_completions');
    texts.rewrite((text) => text.toUpperCase());
    expect(texts.body()).toEqual({ messages: [{ role: 'user', content: 'HI' }] });
    expect(texts.routingBody()).toEqual({ messages: [{ role: 'user', content: 'ROUTED' }] });
    expect(routing.messages[0].content).toBe('routed');
  });

  // Good test: every step reads the request; it is walked once, and again only after a change.
  it('reads the request once, and again after a change', () => {
    const texts = new WorkflowRequestTexts(body(), undefined, 'chat_completions');
    const first = texts.read();
    expect(texts.read()).toBe(first);
    texts.rewrite((text) => `${text}!`);
    const second = texts.read();
    expect(second).toEqual([{ role: 'user', message: 0, text: 'hi!' }]);
    expect(texts.read()).toBe(second);
  });

  describe('files', () => {
    const image = { type: 'image_url', image_url: { url: 'https://x/a.png' } };
    const withImages = () => ({
      messages: [
        { role: 'user', content: [{ type: 'text', text: 'first' }, image] },
        { role: 'assistant', content: 'ok' },
        { role: 'user', content: [{ type: 'text', text: 'second' }, image, image] },
        { role: 'tool', content: [image] },
      ],
    });

    it('counts the images and files of the whole request', () => {
      const texts = new WorkflowRequestTexts(withImages(), undefined, 'chat_completions');
      expect(texts.files(false)).toBe(4);
      expect(new WorkflowRequestTexts(body(), undefined, 'chat_completions').files(false)).toBe(0);
    });

    // Good test: a step that reads the latest message is not stopped by an image of an earlier turn.
    it('counts only from the last message the user wrote, for a step that reads the latest', () => {
      const texts = new WorkflowRequestTexts(withImages(), undefined, 'chat_completions');
      expect(texts.files(true)).toBe(3);
    });

    it('counts them all when the user wrote nothing', () => {
      const messages = [{ role: 'assistant', content: [{ type: 'text', text: 'hi' }, image] }];
      const texts = new WorkflowRequestTexts({ messages }, undefined, 'chat_completions');
      expect(texts.files(true)).toBe(1);
    });
  });
});
