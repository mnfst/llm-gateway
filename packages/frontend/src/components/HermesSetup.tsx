import { createSignal, Show, type Component } from 'solid-js';
import CopyButton from './CopyButton.jsx';
import SubAgentHint from './SubAgentHint.jsx';
import CodeBlock from './CodeBlock.jsx';
import { EyeIcon } from './icons.jsx';
import { highlight } from '../services/syntax-highlight.js';

type SubTab = 'cli' | 'wizard';

interface Props {
  apiKey: string | null;
  keyPrefix: string | null;
  baseUrl: string;
}

const OnboardField: Component<{
  label: string;
  value: string;
  copyable?: boolean;
}> = (props) => (
  <div class="setup-onboard-fields__row" role="listitem">
    <span class="setup-onboard-fields__label">{props.label}</span>
    <span class="setup-onboard-fields__value">
      <code>{props.value}</code>
      <Show when={props.copyable}>
        <CopyButton text={props.value} />
      </Show>
    </span>
  </div>
);

const HermesSetup: Component<Props> = (props) => {
  const [subTab, setSubTab] = createSignal<SubTab>('cli');
  const [cliKeyRevealed, setCliKeyRevealed] = createSignal(false);
  const [wizKeyRevealed, setWizKeyRevealed] = createSignal(false);

  const hasFullKey = () => !!props.apiKey;
  const masked = () => (props.keyPrefix ? `${props.keyPrefix}...` : 'mnfst_YOUR_KEY');
  const copyKey = () => props.apiKey ?? masked();
  const cliKey = () => (cliKeyRevealed() && props.apiKey ? props.apiKey : masked());
  const wizKey = () => (wizKeyRevealed() && props.apiKey ? props.apiKey : masked());

  const yamlConfig = () =>
    `model:\n  provider: custom\n  base_url: ${props.baseUrl}\n  api_key: ${cliKey()}\n  default: auto`;
  const yamlConfigCopy = () =>
    `model:\n  provider: custom\n  base_url: ${props.baseUrl}\n  api_key: ${copyKey()}\n  default: auto`;

  return (
    <div class="setup-agents-card">
      <p class="setup-step__desc">
        Point Hermes at the Manifest endpoint to route requests across multiple models.
      </p>

      <div
        class="setup-segment setup-segment--full"
        role="tablist"
        aria-label="Configuration method"
      >
        <button
          class="setup-segment__btn"
          classList={{ 'setup-segment__btn--active': subTab() === 'cli' }}
          onClick={() => setSubTab('cli')}
          role="tab"
          aria-selected={subTab() === 'cli'}
        >
          Configuration file
        </button>
        <button
          class="setup-segment__btn"
          classList={{ 'setup-segment__btn--active': subTab() === 'wizard' }}
          onClick={() => setSubTab('wizard')}
          role="tab"
          aria-selected={subTab() === 'wizard'}
        >
          Hermes onboard
        </button>
      </div>

      <Show when={subTab() === 'cli'}>
        <p class="setup-method__hint">Open the Hermes configuration file:</p>
        <CodeBlock code="hermes config edit" language="bash" />

        <p class="setup-method__hint" style="margin-top: 12px;">
          Add the following <code class="setup-model-hint__code">model:</code> section to your{' '}
          <code class="setup-model-hint__code">config.yaml</code>:
        </p>
        <div class="setup-cli-block">
          <div class="setup-cli-block__actions">
            <Show when={hasFullKey()}>
              <button
                class="setup-onboard-fields__eye"
                onClick={() => setCliKeyRevealed(!cliKeyRevealed())}
                aria-label={cliKeyRevealed() ? 'Hide API key' : 'Reveal API key'}
                title={cliKeyRevealed() ? 'Hide key' : 'Reveal key'}
              >
                <EyeIcon open={cliKeyRevealed()} size={14} />
              </button>
            </Show>
            <CopyButton text={yamlConfigCopy()} />
          </div>
          <div class="setup-method__code">
            <pre style="margin: 0; white-space: pre-wrap; word-break: break-all;">
              <code class="hljs language-yaml" innerHTML={highlight(yamlConfig(), 'yaml')} />
            </pre>
          </div>
        </div>

        <div class="setup-onboard-fields" role="list" aria-label="Configuration values">
          <OnboardField label="provider" value="custom" copyable />
          <OnboardField label="base_url" value={props.baseUrl} copyable />
          <div class="setup-onboard-fields__row" role="listitem">
            <span class="setup-onboard-fields__label">api_key</span>
            <span class="setup-onboard-fields__value">
              <code>{cliKey()}</code>
              <Show when={hasFullKey()}>
                <button
                  class="setup-onboard-fields__eye"
                  onClick={() => setCliKeyRevealed(!cliKeyRevealed())}
                  aria-label={cliKeyRevealed() ? 'Hide API key' : 'Reveal API key'}
                  title={cliKeyRevealed() ? 'Hide key' : 'Reveal key'}
                >
                  <EyeIcon open={cliKeyRevealed()} size={14} />
                </button>
              </Show>
              <CopyButton text={copyKey()} />
            </span>
          </div>
          <OnboardField label="default" value="auto" copyable />
        </div>
      </Show>

      <Show when={subTab() === 'wizard'}>
        <p class="setup-method__hint">
          Run the onboarding wizard and select <strong>Custom endpoint</strong> when prompted. Then
          enter the following values:
        </p>
        <CodeBlock code="hermes model" language="bash" />
        <div class="setup-onboard-fields" role="list" aria-label="Configuration values">
          <OnboardField label="API base URL" value={props.baseUrl} copyable />
          <div class="setup-onboard-fields__row" role="listitem">
            <span class="setup-onboard-fields__label">API Key</span>
            <span class="setup-onboard-fields__value">
              <code>{wizKey()}</code>
              <Show when={hasFullKey()}>
                <button
                  class="setup-onboard-fields__eye"
                  onClick={() => setWizKeyRevealed(!wizKeyRevealed())}
                  aria-label={wizKeyRevealed() ? 'Hide API key' : 'Reveal API key'}
                  title={wizKeyRevealed() ? 'Hide key' : 'Reveal key'}
                >
                  <EyeIcon open={wizKeyRevealed()} size={14} />
                </button>
              </Show>
              <CopyButton text={copyKey()} />
            </span>
          </div>
          <OnboardField label="Model name" value="auto" copyable />
        </div>
      </Show>

      <SubAgentHint />
    </div>
  );
};

export default HermesSetup;
