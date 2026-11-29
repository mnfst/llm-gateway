import { createMemo, createResource, createSignal, Show, type Component } from 'solid-js';
import { getAvailableModels } from '../services/api/routing.js';
import CopyButton from './CopyButton.jsx';
import CodeBlock from './CodeBlock.jsx';
import Select from './Select.jsx';

interface Props {
  apiKey: string | null;
  keyPrefix: string | null;
  baseUrl: string;
  agentName?: string;
}

interface LocalModel {
  id: string;
  name: string;
  context: number;
}

function getOpenCodeConfig(
  baseUrl: string,
  apiKey: string,
  localModels: LocalModel[],
  selectedModel: string,
): string {
  const model = `manifest/${selectedModel}`;
  const models = {
    auto: { name: 'Manifest Auto' },
    ...Object.fromEntries(
      localModels.map(({ id, name, context }) => [
        id,
        {
          name,
          // Leave most of a small local window free for instructions and tools.
          limit: { context, output: Math.max(1, Math.min(4096, Math.floor(context / 4))) },
        },
      ]),
    ),
  };
  return JSON.stringify(
    {
      $schema: 'https://opencode.ai/config.json',
      provider: {
        manifest: {
          npm: '@ai-sdk/openai-compatible',
          name: 'Manifest',
          options: { baseURL: baseUrl, apiKey },
          models,
        },
      },
      model,
      ...(selectedModel !== 'auto' && {
        small_model: model,
        default_agent: 'manifest-local',
        agent: {
          'manifest-local': {
            mode: 'primary',
            description: 'Focused file edits and tests on a local model.',
            prompt:
              'Inspect only the files relevant to the task. Make the smallest correct edit and run the relevant tests from the project directory. Keep the final answer short.',
            permission: {
              skill: 'deny',
              task: 'deny',
              todowrite: 'deny',
              webfetch: 'deny',
            },
          },
        },
      }),
    },
    null,
    2,
  );
}

const EyeIcon: Component<{ open: boolean }> = (props) => (
  <svg
    width="14"
    height="14"
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    stroke-width="2"
    stroke-linecap="round"
    stroke-linejoin="round"
    aria-hidden="true"
  >
    <Show
      when={props.open}
      fallback={
        <>
          <path d="M2.062 12.348a1 1 0 0 1 0-.696 10.75 10.75 0 0 1 19.876 0 1 1 0 0 1 0 .696 10.75 10.75 0 0 1-19.876 0" />
          <circle cx="12" cy="12" r="3" />
        </>
      }
    >
      <path d="M10.733 5.076a10.744 10.744 0 0 1 11.205 6.575 1 1 0 0 1 0 .696 10.747 10.747 0 0 1-1.444 2.49" />
      <path d="M14.084 14.158a3 3 0 0 1-4.242-4.242" />
      <path d="M17.479 17.499a10.75 10.75 0 0 1-15.417-5.151 1 1 0 0 1 0-.696 10.75 10.75 0 0 1 4.446-5.143" />
      <path d="m2 2 20 20" />
    </Show>
  </svg>
);

const OpenCodeSetup: Component<Props> = (props) => {
  const [keyRevealed, setKeyRevealed] = createSignal(false);
  const [availableModels] = createResource(
    () => props.agentName,
    async (agentName) => {
      try {
        return await getAvailableModels(agentName);
      } catch {
        return [];
      }
    },
  );

  const [modelChoice, setModelChoice] = createSignal<string>();
  const localModels = createMemo(() =>
    (availableModels() ?? []).flatMap((model): LocalModel[] => {
      const id = model.public_model_id;
      const context = model.runtime_context_window;
      if (model.auth_type !== 'local' || !id || id === 'auto' || !context) return [];
      return [{ id, name: model.display_name ?? id, context }];
    }),
  );
  const modelOptions = () => [
    { value: 'auto', label: 'Manifest Auto' },
    ...localModels().map((model) => ({ value: model.id, label: model.name })),
  ];
  const selectedModel = () => {
    const choice = modelChoice();
    if (choice && modelOptions().some((option) => option.value === choice)) return choice;
    return availableModels()?.length === 1 ? (localModels()[0]?.id ?? 'auto') : 'auto';
  };

  const placeholderKey = 'mnfst_YOUR_KEY';
  const hasFullKey = () => !!props.apiKey;
  const masked = () => (props.keyPrefix ? `${props.keyPrefix}...` : placeholderKey);
  const copyKey = () => props.apiKey ?? placeholderKey;
  const visibleKey = () => {
    if (!props.apiKey) return placeholderKey;
    return keyRevealed() ? props.apiKey : masked();
  };

  const settingsCopy = createMemo(() =>
    getOpenCodeConfig(props.baseUrl, copyKey(), localModels(), selectedModel()),
  );
  const settingsShown = createMemo(() =>
    getOpenCodeConfig(props.baseUrl, visibleKey(), localModels(), selectedModel()),
  );

  return (
    <div class="setup-agents-card">
      <Show
        when={!availableModels.loading}
        fallback={
          <p class="setup-method__hint" role="status">
            Checking connected models…
          </p>
        }
      >
        <Show when={localModels().length > 0}>
          <div class="opencode-setup__model">
            <Select
              label="OpenCode model"
              options={modelOptions()}
              value={selectedModel()}
              onChange={setModelChoice}
            />
          </div>
        </Show>
        <p class="setup-method__hint">
          <Show
            when={selectedModel() !== 'auto'}
            fallback={
              <>
                Add this block to your global{' '}
                <code class="setup-model-hint__code">~/.config/opencode/opencode.json</code>.
              </>
            }
          >
            Add this block to <code class="setup-model-hint__code">opencode.json</code> in your
            project. OpenCode will start with the focused Manifest Local agent.
          </Show>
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
                <EyeIcon open={keyRevealed()} />
              </button>
            </Show>
            <CopyButton text={settingsCopy()} />
          </div>
          <CodeBlock code={settingsShown()} language="json" />
        </div>
      </Show>
    </div>
  );
};

export default OpenCodeSetup;
