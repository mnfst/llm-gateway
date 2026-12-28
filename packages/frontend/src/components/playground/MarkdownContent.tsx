import {
  createMemo,
  createResource,
  createSignal,
  onCleanup,
  Show,
  type Component,
} from 'solid-js';
import type { Tokens } from 'marked';
import { highlight, isSupported } from '../../services/syntax-highlight.js';

function escapeHtml(s: string): string {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

// marked's fenced-code renderer. Supported languages get highlighted with the
// slim hljs core; everything else (and unlabelled blocks) is escaped to plain
// text. Both paths keep the `hljs` class so styles/syntax-highlight.css applies.
function renderCodeBlock({ text, lang }: Tokens.Code): string {
  if (lang && isSupported(lang)) {
    return `<pre><code class="hljs language-${lang}">${highlight(text, lang)}</code></pre>`;
  }
  return `<pre><code class="hljs">${escapeHtml(text)}</code></pre>`;
}

type MarkdownRenderer = (text: string) => string;

// `marked` (~70 KB) + `dompurify` (~50 KB) are only needed once an assistant
// message renders, so load them lazily and once. The module-level promise also
// guarantees `marked.use()` runs a single time no matter how many
// MarkdownContent instances mount.
let rendererPromise: Promise<MarkdownRenderer> | null = null;

function loadRenderer(): Promise<MarkdownRenderer> {
  if (!rendererPromise) {
    rendererPromise = Promise.all([import('marked'), import('dompurify')]).then(
      ([{ marked }, { default: DOMPurify }]) => {
        marked.use({
          async: false,
          gfm: true,
          breaks: true,
          renderer: { code: renderCodeBlock },
        });
        // Any anchor that opens a new tab must carry rel="noopener noreferrer"
        // so links inside untrusted model output can't reverse-tabnab the app.
        DOMPurify.addHook('afterSanitizeAttributes', (node) => {
          if (node.tagName === 'A' && node.hasAttribute('target')) {
            node.setAttribute('rel', 'noopener noreferrer');
          }
        });
        return (text: string) =>
          DOMPurify.sanitize(marked.parse(text) as string, {
            ALLOWED_ATTR: ['href', 'title', 'class', 'target', 'rel'],
            FORBID_TAGS: ['style', 'iframe', 'form', 'input', 'script'],
            FORBID_ATTR: ['onerror', 'onload', 'onclick', 'onmouseover', 'onfocus', 'style'],
          });
      },
    );
  }
  return rendererPromise;
}

// Every render re-parses the whole answer, so its cost grows with the answer.
// While streaming, wait this many times the cost of the last render before the
// next one: the share of the main thread spent here stays flat at any length.
// The upper bound keeps the text moving after one unusually slow render.
const STREAM_WAIT_RATIO = 4;
const STREAM_MIN_WAIT_MS = 16;
const STREAM_MAX_WAIT_MS = 1000;

interface Props {
  text: string;
  class?: string;
  /** More text is coming: `text` may be shown a little late until this clears. */
  streaming?: boolean;
}

const MarkdownContent: Component<Props> = (props) => {
  const [renderMarkdown] = createResource(loadRenderer);
  const [retry, setRetry] = createSignal(0);
  let timer: ReturnType<typeof setTimeout> | undefined;
  let nextRenderAt = 0;

  const cancelTimer = () => {
    clearTimeout(timer);
    timer = undefined;
  };
  onCleanup(cancelTimer);

  const html = createMemo<string | null>((shown) => {
    const render = renderMarkdown();
    if (!render) return null;
    const text = props.text ?? '';
    retry();
    const start = performance.now();
    if (props.streaming && start < nextRenderAt) {
      // A timer, not requestAnimationFrame: frames stop in a hidden tab.
      timer ??= setTimeout(() => {
        cancelTimer();
        setRetry((n) => n + 1);
      }, nextRenderAt - start);
      return shown;
    }
    cancelTimer();
    const next = render(text);
    const end = performance.now();
    const wait = Math.max(STREAM_MIN_WAIT_MS, (end - start) * STREAM_WAIT_RATIO);
    nextRenderAt = end + Math.min(STREAM_MAX_WAIT_MS, wait);
    return next;
  }, null);

  return (
    <Show
      when={html() != null}
      fallback={<pre class={`${props.class ?? ''} markdown-loading`.trim()}>{props.text}</pre>}
    >
      <div class={props.class} innerHTML={html()!} />
    </Show>
  );
};

export default MarkdownContent;
