import { createSignal, Show, type Component } from 'solid-js';
import CopyButton from './CopyButton.jsx';
import CodeBlock from './CodeBlock.jsx';
import { EyeIcon } from './icons.jsx';
import { getClaudeCodeSettingsSnippet } from '../services/framework-snippets.js';

interface Props {
  apiKey: string | null;
  keyPrefix: string | null;
  baseUrl: string;
}

const ClaudeCodeSetup: Component<Props> = (props) => {
  const [keyRevealed, setKeyRevealed] = createSignal(false);

  const hasFullKey = () => !!props.apiKey;
  const masked = () => (props.keyPrefix ? `${props.keyPrefix}...` : 'mnfst_YOUR_KEY');
  const copyKey = () => props.apiKey ?? masked();
  const visibleKey = () => (keyRevealed() && props.apiKey ? props.apiKey : masked());

  const settingsCopy = () => getClaudeCodeSettingsSnippet(props.baseUrl, copyKey());
  const settingsShown = () => getClaudeCodeSettingsSnippet(props.baseUrl, visibleKey());

  return (
    <div class="setup-agents-card">
      <p class="setup-method__hint">
        Add this block to <code class="setup-model-hint__code">~/.claude/settings.json</code>. Every{' '}
        <code class="setup-model-hint__code">claude</code> run will route through Manifest with{' '}
        <code class="setup-model-hint__code">auto</code>.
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
          <CopyButton text={settingsCopy()} />
        </div>
        <CodeBlock code={settingsShown()} language="json" />
      </div>

      <p class="setup-method__hint">
        Through a gateway, Claude Code assumes a 200k context window and compacts long sessions
        early. For long-context work, pin a 1M model instead of{' '}
        <code class="setup-model-hint__code">auto</code>, for example{' '}
        <code class="setup-model-hint__code">/model claude-opus-5-5[1m]</code>.
      </p>
    </div>
  );
};

export default ClaudeCodeSetup;
