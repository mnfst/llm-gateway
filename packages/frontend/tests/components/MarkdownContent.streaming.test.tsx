// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { batch, createSignal } from 'solid-js';
import { render, waitFor } from '@solidjs/testing-library';
import DOMPurify from 'dompurify';
import MarkdownContent from '../../src/components/playground/MarkdownContent';

const SAMPLES: Record<string, string> = {
  prose: '# Title\n\nSome **bold**, _em_ and `code`.\nSecond line.\n\n---\n\nBye',
  'nested and loose lists': '- one\n  - two\n    1. three\n\n- four\n\n  para\n\n5. five\n6. six',
  table: '| a | b |\n|---|:-:|\n| 1 | **2** |\n| 3 | `4` |\n\nafter',
  'fence spanning chunks': 'Look:\n\n```typescript\nconst x = "<b>";\n\n\nif (x) {}\n```\n\nDone.',
  'unclosed fence': 'Start\n\n```js\nconst a = 1;\n\n# not a title\n<script>alert(1)</script>',
  'unclosed tilde fence': '~~~\n```\nstill code\n',
  'late reference link':
    'See [docs][d] and [other].\n\ntext\n\n[d]: https://example.com "T"\n[other]: /x',
  'raw html':
    '<div class="k"><p>in <b>html</p>\n\n*md*\n\n</div>\n\n<details><summary>s</summary>x',
  'unclosed html':
    'a <b>bold\n\n<table><tr><td>cell\n\nafter <a href="https://x.y" target="_blank">l',
  'setext heading': 'para\nline\n===\n\nother\n---\n',
  quote: '> quote\nlazy\n>\n> - item\n\nend &amp; &lt;i&gt; 😀',
};

const HOSTILE =
  'x <img src=x onerror="alert(1)">\n\n<script>alert(1)</script>\n\n' +
  '<a href="javascript:alert(1)" onclick="alert(1)">a</a>\n\n[b](javascript:alert(1))\n\n' +
  '<svg onload=alert(1)><style>*{}</style></svg><iframe src="//evil"></iframe>\n\n' +
  '```html\n<script>alert(2)</script>\n```\n\n<form><input onfocus=alert(1) autofocus></form>';

function expectSafe(root: Element) {
  expect(root.querySelector('script, style, iframe, form, input')).toBeNull();
  for (const el of root.querySelectorAll('*')) {
    for (const { name, value } of el.attributes) {
      expect(name).not.toMatch(/^on/i);
      expect(value).not.toMatch(/javascript:/i);
    }
  }
}

async function mountStream(first = '') {
  const [text, setText] = createSignal(first);
  const [streaming, setStreaming] = createSignal(true);
  const view = render(() => <MarkdownContent class="md" text={text()} streaming={streaming()} />);
  await waitFor(() => expect(view.container.querySelector('div.md')).not.toBeNull());
  return { ...view, md: () => view.container.querySelector('div.md')!, setText, setStreaming };
}

describe('MarkdownContent while streaming', () => {
  const sanitize = vi.spyOn(DOMPurify, 'sanitize');

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'performance'] });
    // Frames never fire in a hidden tab; nothing here may depend on them.
    vi.stubGlobal('requestAnimationFrame', () => 0);
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    sanitize.mockReset();
  });

  it('renders a burst of tokens once, and always shows the last one', async () => {
    const { md, setText } = await mountStream('w0');
    sanitize.mockClear();
    for (let i = 1; i <= 50; i++) setText((t) => `${t} w${i}`);
    expect(sanitize).not.toHaveBeenCalled();
    vi.advanceTimersByTime(20);
    expect(sanitize).toHaveBeenCalledTimes(1);
    expect(md().textContent).toContain('w50');
    vi.advanceTimersByTime(5000);
    expect(sanitize).toHaveBeenCalledTimes(1);
  });

  it.each([
    [100, 400],
    [3000, 1000],
  ])('waits after a %i ms render for %i ms', async (cost, wait) => {
    const { md, setText } = await mountStream('a');
    vi.advanceTimersByTime(20);
    sanitize.mockImplementationOnce(((html: string) => {
      vi.advanceTimersByTime(cost);
      return html;
    }) as never);
    setText('a b');
    setText('a b c');
    vi.advanceTimersByTime(wait - 1);
    expect(md().textContent).not.toContain('c');
    vi.advanceTimersByTime(1);
    expect(md().textContent).toContain('c');
  });

  it('renders everything at once when the stream ends, without a timer', async () => {
    const { md, setText, setStreaming } = await mountStream('a');
    setText('a b');
    batch(() => {
      setText('a b **c**');
      setStreaming(false);
    });
    expect(md().querySelector('strong')?.textContent).toBe('c');
    expect(vi.getTimerCount()).toBe(0);
  });

  it('shows the pending text when the end arrives with no new text', async () => {
    const { md, setText, setStreaming } = await mountStream('a');
    setText('a b');
    expect(md().textContent).not.toContain('b');
    setStreaming(false);
    expect(md().textContent).toContain('b');
  });

  it('still shows the last token when the connection hangs without an end', async () => {
    const { md, setText } = await mountStream('a');
    setText('a tail');
    vi.advanceTimersByTime(1000);
    expect(md().textContent).toContain('tail');
  });

  it('drops the pending render when the answer is removed', async () => {
    const { setText, unmount } = await mountStream('a');
    setText('a b');
    expect(vi.getTimerCount()).toBe(1);
    sanitize.mockClear();
    unmount();
    expect(vi.getTimerCount()).toBe(0);
    vi.advanceTimersByTime(5000);
    expect(sanitize).not.toHaveBeenCalled();
  });

  it.each(Object.entries(SAMPLES))(
    'ends with the same HTML as a plain render: %s',
    async (_, s) => {
      const whole = render(() => <MarkdownContent class="md" text={s} />);
      await waitFor(() => expect(whole.container.querySelector('div.md')).not.toBeNull());
      const { md, setText, setStreaming } = await mountStream();
      for (let i = 3; i < s.length + 3; i += 3) {
        setText(s.slice(0, i));
        vi.advanceTimersByTime(7);
      }
      setStreaming(false);
      expect(md().innerHTML).toBe(whole.container.querySelector('div.md')!.innerHTML);
    },
  );

  it('sanitizes every partial answer', { timeout: 30_000 }, async () => {
    const { md, setText } = await mountStream();
    sanitize.mockClear();
    let updates = 0;
    for (let i = 5; i < HOSTILE.length + 5; i += 5) {
      setText(HOSTILE.slice(0, i));
      vi.advanceTimersByTime(20);
      updates++;
      expectSafe(md());
    }
    expect(sanitize).toHaveBeenCalledTimes(updates);
  });
});
