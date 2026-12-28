import { createEffect, createSignal, For, Show, type Component } from 'solid-js';
import CopyButton from './CopyButton.jsx';
import { EyeIcon } from './icons.jsx';
import { highlight } from '../services/syntax-highlight.js';
import {
  type ToolkitId,
  type OpenAILangId,
  type OpenAIApiId,
  TOOLKIT_TABS,
  SDK_LANG_TOGGLE,
  OPENAI_API_TOGGLE,
  getStoredToolkit,
  storeToolkit,
  getStoredOpenAILang,
  storeOpenAILang,
  getSnippetForToolkit,
  getLangForToolkit,
  withModel,
} from '../services/framework-snippets.js';

interface Props {
  apiKey: string | null;
  keyPrefix: string | null;
  baseUrl: string;
  hideFullKey?: boolean;
  defaultToolkit?: ToolkitId;
  /**
   * Extra request headers to weave into every snippet (OpenAI's defaultHeaders,
   * Vercel AI's headers, LangChain's configuration.defaultHeaders, curl -H).
   * Used by the header-tier "How to send this" modal.
   */
  customHeaders?: Record<string, string>;
  /** The model the code asks for. Default: `auto`, the key's own routing. */
  model?: string;
}

const FrameworkSnippets: Component<Props> = (props) => {
  const [activeTab, setActiveTab] = createSignal<ToolkitId>(
    props.defaultToolkit ?? getStoredToolkit(),
  );
  const [openaiLang, setOpenaiLang] = createSignal<OpenAILangId>(getStoredOpenAILang());
  const [openaiApi, setOpenaiApi] = createSignal<OpenAIApiId>('responses');
  const [keyRevealed, setKeyRevealed] = createSignal(!props.hideFullKey);

  createEffect(() => {
    if (props.defaultToolkit) setActiveTab(props.defaultToolkit);
  });

  const hasFullKey = () => !!props.apiKey;
  const maskedKey = () => (props.keyPrefix ? `${props.keyPrefix}...` : 'mnfst_YOUR_KEY');
  const copyKey = () => props.apiKey ?? maskedKey();
  const displayKey = () => {
    if (!hasFullKey()) return maskedKey();
    return keyRevealed() ? props.apiKey! : maskedKey();
  };

  const handleTabChange = (id: ToolkitId) => {
    setActiveTab(id);
    storeToolkit(id);
  };

  const handleLangChange = (id: OpenAILangId) => {
    setOpenaiLang(id);
    storeOpenAILang(id);
  };

  const model = () => props.model ?? 'auto';
  const snippetWith = (key: string) =>
    withModel(
      getSnippetForToolkit(
        activeTab(),
        props.baseUrl,
        key,
        openaiLang(),
        props.customHeaders,
        openaiApi(),
      ),
      model(),
    );
  const snippet = () => snippetWith(displayKey());
  const snippetForCopy = () => snippetWith(copyKey());
  const language = () => getLangForToolkit(activeTab(), openaiLang());

  const headerEntries = (): [string, string][] =>
    props.customHeaders ? Object.entries(props.customHeaders) : [];

  return (
    <div class="framework-snippets">
      <div class="setup-method-tabs">
        <Show when={!props.defaultToolkit}>
          <div class="panel__tabs" role="tablist" aria-label="SDK / toolkit">
            <For each={TOOLKIT_TABS}>
              {(t) => (
                <button
                  class="panel__tab"
                  classList={{ 'panel__tab--active': activeTab() === t.id }}
                  onClick={() => handleTabChange(t.id)}
                  role="tab"
                  aria-selected={activeTab() === t.id}
                >
                  <Show when={t.icon}>
                    <img src={t.icon} alt="" class="panel__tab-icon" width="16" height="16" />
                  </Show>
                  {t.label}
                </button>
              )}
            </For>
          </div>
        </Show>

        <Show
          when={
            activeTab() === 'openai-sdk' ||
            activeTab() === 'anthropic-sdk' ||
            activeTab() === 'vercel-ai-sdk'
          }
        >
          <div class="framework-snippets__toggle-row">
            <div class="toolkit-lang-toggle" role="tablist" aria-label="Language">
              <For each={SDK_LANG_TOGGLE}>
                {(lang) => (
                  <button
                    class="toolkit-lang-toggle__btn"
                    classList={{ 'toolkit-lang-toggle__btn--active': openaiLang() === lang.id }}
                    onClick={() => handleLangChange(lang.id)}
                    role="tab"
                    aria-selected={openaiLang() === lang.id}
                  >
                    <img src={lang.icon} alt="" width="14" height="14" />
                    {lang.label}
                  </button>
                )}
              </For>
            </div>

            <Show when={activeTab() === 'openai-sdk'}>
              <div class="toolkit-api-toggle" role="tablist" aria-label="OpenAI API">
                <For each={OPENAI_API_TOGGLE}>
                  {(api) => (
                    <button
                      class="toolkit-api-toggle__btn"
                      classList={{ 'toolkit-api-toggle__btn--active': openaiApi() === api.id }}
                      onClick={() => setOpenaiApi(api.id)}
                      role="tab"
                      aria-selected={openaiApi() === api.id}
                    >
                      {api.label}
                    </button>
                  )}
                </For>
              </div>
            </Show>
          </div>
        </Show>

        <div class="setup-method-tabs__content">
          <div class="setup-cli-block">
            <div class="setup-cli-block__actions">
              <Show when={hasFullKey()}>
                <button
                  class="modal-terminal__copy"
                  onClick={() => setKeyRevealed(!keyRevealed())}
                  aria-label={keyRevealed() ? 'Hide API key in code' : 'Reveal API key in code'}
                  title={keyRevealed() ? 'Hide key' : 'Reveal key'}
                >
                  <EyeIcon open={keyRevealed()} />
                </button>
              </Show>
              <CopyButton text={snippetForCopy().code} />
            </div>
            <div class="setup-method__code">
              <pre style="margin: 0; white-space: pre-wrap; word-break: break-all;">
                <code
                  class={`hljs language-${language()}`}
                  innerHTML={highlight(snippet().code, language())}
                />
              </pre>
            </div>
          </div>
        </div>
      </div>

      <div class="setup-onboard-fields" role="list" aria-label="Connection details">
        <div class="setup-onboard-fields__row" role="listitem">
          <span class="setup-onboard-fields__label">Base URL</span>
          <span class="setup-onboard-fields__value">
            <code>{props.baseUrl}</code>
            <CopyButton text={props.baseUrl} />
          </span>
        </div>
        <div class="setup-onboard-fields__row" role="listitem">
          <span class="setup-onboard-fields__label">API Key</span>
          <span class="setup-onboard-fields__value">
            <code>{displayKey()}</code>
            <Show when={hasFullKey()}>
              <button
                class="setup-onboard-fields__eye"
                onClick={() => setKeyRevealed(!keyRevealed())}
                aria-label={keyRevealed() ? 'Hide API key' : 'Reveal API key'}
                title={keyRevealed() ? 'Hide key' : 'Reveal key'}
              >
                <EyeIcon open={keyRevealed()} />
              </button>
            </Show>
            <CopyButton text={copyKey()} />
          </span>
        </div>
        <div class="setup-onboard-fields__row" role="listitem">
          <span class="setup-onboard-fields__label">Model</span>
          <span class="setup-onboard-fields__value">
            <code>{model()}</code>
            <CopyButton text={model()} />
          </span>
        </div>
        <For each={headerEntries()}>
          {([key, value]) => (
            <div class="setup-onboard-fields__row" role="listitem">
              <span class="setup-onboard-fields__label">
                Header <code>{key}</code>
              </span>
              <span class="setup-onboard-fields__value">
                <code>{value}</code>
                <CopyButton text={value} />
              </span>
            </div>
          )}
        </For>
      </div>
    </div>
  );
};

export default FrameworkSnippets;
