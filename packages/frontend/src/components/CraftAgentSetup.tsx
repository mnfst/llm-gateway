import { createSignal, Show, type Component } from 'solid-js';
import CopyButton from './CopyButton.jsx';
import CodeBlock from './CodeBlock.jsx';
import { EyeIcon } from './icons.jsx';

interface Props {
  apiKey: string | null;
  keyPrefix: string | null;
  baseUrl: string;
}

const CraftAgentSetup: Component<Props> = (props) => {
  const [keyRevealed, setKeyRevealed] = createSignal(false);

  const hasFullKey = () => !!props.apiKey;
  const masked = () => (props.keyPrefix ? `${props.keyPrefix}...` : 'mnfst_YOUR_KEY');
  const copyKey = () => props.apiKey ?? masked();
  const visibleKey = () => (keyRevealed() && props.apiKey ? props.apiKey : masked());

  return (
    <div class="setup-agents-card">
      <p class="setup-method__hint">
        In Craft, add an API-key connection and choose the{' '}
        <code class="setup-model-hint__code">Manifest</code> provider preset. Use model{' '}
        <code class="setup-model-hint__code">auto</code> and paste this API key:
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
          <CopyButton text={copyKey()} />
        </div>
        <CodeBlock code={visibleKey()} language="text" />
      </div>
    </div>
  );
};

export default CraftAgentSetup;
