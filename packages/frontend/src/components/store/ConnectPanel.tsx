import { createResource, Show, type Component } from 'solid-js';
import { Dynamic } from 'solid-js/web';
import type { Panel } from '../../services/panel.js';
import { getAgents, getCustomProviders, getProviders } from '../../services/api.js';
import { getPlaygroundAgent } from '../../services/api/playground.js';
import {
  enableOnEveryKey,
  newlyActiveConnections,
  trackActiveConnections,
} from '../../services/connection-access.js';
import { connectionTitle, readConnectTarget, type Connection } from '../../services/connections.js';
import { PROVIDERS } from '../../services/providers.js';
import ProviderSelectContent from '../ProviderSelectContent.jsx';
import SidePanel from '../ui/SidePanel.jsx';
import ProviderChoices from './ProviderChoices.jsx';
import ReplaceKey from './ReplaceKey.jsx';
import SignInAgain, { signsIn } from './SignInAgain.jsx';
import '../../styles/routing.css';

export interface ConnectPanelProps {
  panel: Panel;
  connections: Connection[];
  showLocal: boolean;
  onChanged: () => void;
}

/** Views of this panel, as `usePanel` names them. */
export const CONNECT_VIEWS = ['add', 'connect', 'key'] as const;

const CUSTOM_FORM = { name: '', baseUrl: '' };

/** A provider form goes through a key. An account without one uses its Playground key. */
async function readConnectContext() {
  const { agents } = (await getAgents()) as { agents: { agent_name: string }[] };
  const playground = async () => (await getPlaygroundAgent()).name;
  const agentName = agents[0]?.agent_name ?? (await playground());
  const [providers, customProviders] = await Promise.all([
    getProviders(agentName),
    getCustomProviders(agentName),
  ]);
  return { agentName, providers, customProviders };
}

/** Add a connection, or give a new credential to one, in the right panel. */
const ConnectPanel: Component<ConnectPanelProps> = (props) => {
  const view = () => {
    const current = props.panel.view();
    return current && (CONNECT_VIEWS as readonly string[]).includes(current.kind) ? current : null;
  };
  const known = trackActiveConnections();
  const [context, { refetch }] = createResource(
    () => view()?.kind === 'connect',
    async () => {
      const loaded = await readConnectContext();
      known.observe(loaded.providers);
      return loaded;
    },
  );
  // Replacing a key must not switch the connection on for a key that had it off:
  // the Playground key has every connection already.
  const [playground] = createResource(
    () => view()?.kind === 'key',
    async () => (await getPlaygroundAgent()).name,
  );

  const target = () => (view()?.kind === 'connect' ? readConnectTarget(view()!.id) : null);
  const replacing = () =>
    props.connections.find((c) => view()?.kind === 'key' && c.id === view()!.id);
  const providerName = () => {
    const id = target()?.providerId;
    return (
      PROVIDERS.find((provider) => provider.id === id)?.name ??
      props.connections.find((connection) => connection.provider === id)?.name
    );
  };
  const title = () => {
    const connection = replacing();
    if (connection) {
      const name = connectionTitle(connection, props.connections);
      return signsIn(connection) ? `Sign in again to ${name}` : `Replace the key of ${name}`;
    }
    if (view()?.kind !== 'connect') return 'Add a provider';
    if (!providerName()) return 'Add a custom provider';
    const custom = target()?.providerId.startsWith('custom:');
    return `${custom ? 'Edit' : 'Connect'} ${providerName()}`;
  };

  /** The form connects through one key: a new connection goes to every key of the account. */
  const changed = async () => {
    const before = known.current();
    await refetch();
    await enableOnEveryKey(newlyActiveConnections(before, known.current()));
    props.onChanged();
    // A custom provider's form has nothing more to show once it is saved.
    if (!target() || target()!.providerId.startsWith('custom:')) props.panel.close();
  };

  return (
    <SidePanel
      open={view() !== null}
      label={title()}
      title={title()}
      contentKey={`${view()?.kind}:${view()?.id}`}
      onClose={props.panel.close}
      onBack={props.panel.canGoBack() ? props.panel.back : undefined}
      class="connect-panel"
    >
      <Show when={view()?.kind === 'add'}>
        <ProviderChoices
          connections={props.connections}
          showLocal={props.showLocal}
          first={view()!.id}
          onPick={(authType, providerId) =>
            props.panel.push('connect', `${authType}:${providerId}`)
          }
          onCustom={() => props.panel.push('connect', 'custom')}
        />
      </Show>
      <Show when={view()?.kind === 'connect' && context.error}>
        <p role="alert">
          The form could not be loaded.{' '}
          <button type="button" class="btn btn--outline btn--sm" onClick={() => void refetch()}>
            Retry
          </button>
        </p>
      </Show>
      <Show when={view()?.kind === 'connect' && !context.error && context.latest}>
        <Show keyed when={view()!.id}>
          <ProviderSelectContent
            agentName={context.latest!.agentName}
            providers={context.latest!.providers}
            customProviders={context.latest!.customProviders}
            providerDeepLink={target()}
            customProviderPrefill={target() ? null : CUSTOM_FORM}
            onUpdate={changed}
            onPollProviders={changed}
            onClose={props.panel.close}
          />
        </Show>
      </Show>
      <Show when={replacing()}>
        {(connection) => (
          <Show when={playground.latest}>
            {(agentName) => (
              <Dynamic
                component={signsIn(connection()) ? SignInAgain : ReplaceKey}
                connection={connection()}
                agentName={agentName()}
                onDone={() => {
                  props.onChanged();
                  props.panel.close();
                }}
              />
            )}
          </Show>
        )}
      </Show>
    </SidePanel>
  );
};

export default ConnectPanel;
