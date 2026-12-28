import { createSignal, Show, type Component } from 'solid-js';
import { getCodexConfigSnippet, getCodexKeyExportSnippet } from 'manifest-shared';
import CopyButton from './CopyButton.jsx';
import CodeBlock from './CodeBlock.jsx';
import { EyeIcon } from './icons.jsx';

interface Props {
  apiKey: string | null;
  keyPrefix: string | null;
  baseUrl: string;
}

const CodexSetup: Component<Props> = (props) => {
  const [keyRevealed, setKeyRevealed] = createSignal(false);

  const placeholderKey = 'mnfst_YOUR_KEY';
  const hasFullKey = () => !!props.apiKey;
  const masked = () => (props.keyPrefix ? `${props.keyPrefix}...` : placeholderKey);
  const copyKey = () => props.apiKey ?? placeholderKey;
  const visibleKey = () => {
    if (!props.apiKey) return placeholderKey;
    return keyRevealed() ? props.apiKey : masked();
  };

  const configCopy = () => getCodexConfigSnippet(props.baseUrl);
  const configShown = () => getCodexConfigSnippet(props.baseUrl);
  const keyExportCopy = () => getCodexKeyExportSnippet(copyKey());
  const keyExportShown = () => getCodexKeyExportSnippet(visibleKey());

  return (
    <div class="setup-agents-card">
      <p class="setup-method__hint">
        Add this block to your global{' '}
        <code class="setup-model-hint__code">~/.codex/config.toml</code>. Codex CLI and Desktop both
        read this file. Restart Codex after you save it.
      </p>

      <div class="setup-cli-block">
        <div class="setup-cli-block__actions">
          <CopyButton text={configCopy()} />
        </div>
        <CodeBlock code={configShown()} language="toml" />
      </div>

      <p class="setup-method__hint">
        Export your Manifest key, then launch Codex CLI from the same terminal. For Desktop, make
        this variable available in the environment that launches the app, then fully quit and reopen
        Codex. An export in a separate terminal does not update a running app.
      </p>

      <div class="setup-cli-block">
        <div class="setup-cli-block__actions">
          <Show when={hasFullKey()}>
            <button
              class="modal-terminal__copy"
              onClick={() => setKeyRevealed(!keyRevealed())}
              aria-label={keyRevealed() ? 'Hide API key' : 'Reveal API key'}
              title={keyRevealed() ? 'Hide key' : 'Reveal key'}
            >
              <EyeIcon open={keyRevealed()} size={14} />
            </button>
          </Show>
          <CopyButton text={keyExportCopy()} />
        </div>
        <CodeBlock code={keyExportShown()} language="bash" />
      </div>
    </div>
  );
};

export default CodexSetup;
