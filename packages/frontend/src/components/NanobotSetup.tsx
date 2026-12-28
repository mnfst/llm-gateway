import { createSignal, Show, type Component } from 'solid-js';
import CopyButton from './CopyButton.jsx';
import CodeBlock from './CodeBlock.jsx';
import { EyeIcon } from './icons.jsx';
import { getNanobotConfigSnippet } from '../services/framework-snippets.js';

interface Props {
  apiKey: string | null;
  keyPrefix: string | null;
  baseUrl: string;
}

const NanobotSetup: Component<Props> = (props) => {
  const [keyRevealed, setKeyRevealed] = createSignal(false);

  const hasFullKey = () => !!props.apiKey;
  const masked = () => (props.keyPrefix ? `${props.keyPrefix}...` : 'mnfst_YOUR_KEY');
  const copyKey = () => props.apiKey ?? masked();
  const visibleKey = () => (keyRevealed() && props.apiKey ? props.apiKey : masked());

  const settingsCopy = () => getNanobotConfigSnippet(props.baseUrl, copyKey());
  const settingsShown = () => getNanobotConfigSnippet(props.baseUrl, visibleKey());

  return (
    <div class="setup-agents-card">
      <p class="setup-method__hint">
        Edit <code class="setup-model-hint__code">~/.nanobot/config.json</code> by updating the
        existing <code class="setup-model-hint__code">agents.defaults</code> values first, then add
        the <code class="setup-model-hint__code">custom</code> provider block below.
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
    </div>
  );
};

export default NanobotSetup;
