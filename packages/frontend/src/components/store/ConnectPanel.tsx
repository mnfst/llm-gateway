import { A, useLocation } from '@solidjs/router';
import { createResource, Show, type Component } from 'solid-js';
import { Dynamic } from 'solid-js/web';
import { AUTH_TYPES } from 'manifest-shared';
import type { Panel } from '../../services/panel.js';
import { getAgents, getCustomProviders, getProviders } from '../../services/api.js';
import { getPlaygroundAgent } from '../../services/api/playground.js';
import {
  enableOnEveryKey,
  newlyActiveConnections,
  trackActiveConnections,
} from '../../services/connection-access.js';
import { connectionTitle, readConnectTarget, readGetTarget } from '../../services/connections.js';
import { modelsFromCatalog } from '../../services/provider-catalog-store.js';
import { getProvider } from '../../services/provider-utils.js';
import type { CustomProviderPrefill } from '../../services/routing-params.js';
import type { StoreData } from '../../services/store-data.js';
import ProviderSelectContent from '../ProviderSelectContent.jsx';
import SidePanel from '../ui/SidePanel.jsx';
import { chooseModelsView } from './ChooseModelsPanel.jsx';
import ProviderChoices, { CONNECT_WAYS } from './ProviderChoices.jsx';
import ReplaceKey from './ReplaceKey.jsx';
import SignInAgain, { signsIn } from './SignInAgain.jsx';
import '../../styles/routing.css';

export interface ConnectPanelProps {
  panel: Panel;
  store: StoreData;
  /** The title of the first step. Default: "Add a provider". */
  addTitle?: string;
}

/** Views of this panel, as `usePanel` names them. */
export const CONNECT_VIEWS = ['add', 'connect', 'get', 'key', 'connected'] as const;

const CUSTOM_FORM = { name: '', baseUrl: '' };

/** What a link can fill in for a custom provider. Kept out of the address: it may hold a key. */
export interface ConnectPrefillState {
  prefill?: CustomProviderPrefill;
}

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
  const location = useLocation<ConnectPrefillState>();
  const connections = () => props.store.connections();
  const onForm = () => view()?.kind === 'connect' || view()?.kind === 'get';
  const known = trackActiveConnections();
  const [context, { refetch }] = createResource(onForm, async () => {
    const loaded = await readConnectContext();
    known.observe(loaded.providers);
    return loaded;
  });
  // Replacing a key must not switch the connection on for a key that had it off:
  // the Playground key has every connection already.
  const [playground] = createResource(
    () => view()?.kind === 'key',
    async () => (await getPlaygroundAgent()).name,
  );

  /** The model the person asked for, when the form was opened from its page. */
  const wanted = () => (view()?.kind === 'get' ? readGetTarget(view()!.id) : null);
  const target = () =>
    wanted() ?? (view()?.kind === 'connect' ? readConnectTarget(view()!.id) : null);
  const wantedName = () => {
    const { authType, providerId, model } = wanted()!;
    return (
      props.store
        .all()
        .find((item) =>
          item.offers.some(
            (offer) =>
              offer.auth_type === authType &&
              offer.provider === providerId &&
              offer.model === model,
          ),
        )?.name ?? model
    );
  };
  /** Connected already, but with an account whose list does not hold the model. */
  const connectedWithoutIt = () =>
    connections().some(
      (connection) =>
        connection.active &&
        connection.provider === wanted()?.providerId &&
        connection.authType === wanted()?.authType,
    );
  const replacing = () => connections().find((c) => view()?.kind === 'key' && c.id === view()!.id);
  const providerName = () => {
    const id = target()?.providerId;
    return (
      getProvider(id)?.name ?? connections().find((connection) => connection.provider === id)?.name
    );
  };
  /** The way to connect picked in the first step, or named by the link that opened the panel. */
  const way = () => AUTH_TYPES.find((type) => view()?.kind === 'add' && type === view()!.id);
  /** The connection just made, once its form is done: `?panel=connected:<connection>`. */
  const made = () => (view()?.kind === 'connected' ? view()!.id : null);
  const madeConnection = () => connections().find((connection) => connection.id === made());
  const title = () => {
    if (made()) return `${madeConnection()?.name ?? 'Your provider'} is connected`;
    const connection = replacing();
    if (connection) {
      const name = connectionTitle(connection, connections());
      return signsIn(connection) ? `Sign in again to ${name}` : `Replace the key of ${name}`;
    }
    if (wanted()) return `Get ${wantedName()}`;
    if (!onForm())
      return (
        CONNECT_WAYS.find((one) => one.id === way())?.title ?? props.addTitle ?? 'Add a provider'
      );
    if (!providerName()) return 'Add a custom provider';
    const custom = target()?.providerId.startsWith('custom:');
    return `${custom ? 'Edit' : 'Connect'} ${providerName()}`;
  };

  /** The form connects through one key: a new connection goes to every key of the account. */
  let updating = 0;
  let closeAsked = false;
  const changed = async () => {
    const opened = view()?.id;
    const model = wanted()?.model;
    const before = known.current();
    updating++;
    try {
      await refetch();
      const added = newlyActiveConnections(before, known.current());
      await enableOnEveryKey(added);
      props.store.reload();
      if (view()?.id !== opened) return;
      // A custom provider's form has nothing more to show once it is saved.
      const saved = !target() || target()!.providerId.startsWith('custom:');
      // A model asked for by name is the only one on: the others come next. Else every model is on.
      if (added[0] && model) props.panel.replace('models', chooseModelsView(added[0], model));
      else if (added[0]) props.panel.replace('connected', added[0]);
      else if (saved || closeAsked) leave();
    } finally {
      updating--;
    }
  };
  const leave = () =>
    wanted() && props.panel.canGoBack() ? props.panel.back() : props.panel.close();
  /** The forms ask to close just before they say what changed, or just after. */
  const askClose = () => {
    const opened = view()?.id;
    closeAsked = true;
    setTimeout(() => {
      if (updating === 0 && view()?.id === opened && onForm()) leave();
      if (updating === 0) closeAsked = false;
    });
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
          connections={connections()}
          showLocal={props.store.selfHosted()}
          way={way()}
          onWay={(authType) => props.panel.push('add', authType)}
          onPick={(authType, providerId) =>
            props.panel.push('connect', `${authType}:${providerId}`)
          }
          onCustom={() => props.panel.push('connect', 'custom')}
        />
      </Show>
      <Show when={made()}>
        {(id) => (
          <div class="connect-panel__made">
            <p>
              {madeConnection()
                ? `All its models are on (${madeConnection()!.modelCount}).`
                : 'All its models are on.'}{' '}
              The ones added later will be too.
            </p>
            <div class="connect-panel__made-actions">
              <button type="button" class="btn btn--primary btn--sm" onClick={props.panel.close}>
                Done
              </button>
              <A
                class="btn btn--outline btn--sm"
                href={
                  madeConnection()
                    ? `/models?provider=${encodeURIComponent(madeConnection()!.provider)}`
                    : `/models?connection=${id()}`
                }
              >
                Manage its models
              </A>
            </div>
          </div>
        )}
      </Show>
      <Show when={wanted()}>
        <div class="connect-panel__get">
          <label class="choose-models__row">
            <input type="checkbox" checked disabled />
            <span class="choose-models__name">{wantedName()}</span>
          </label>
          <span>
            {connectedWithoutIt()
              ? `Your ${providerName()} account does not list this model. Connect another account${
                  modelsFromCatalog(wanted()!.providerId, wanted()!.authType)
                    ? ''
                    : ', or refresh its models'
                }.`
              : `Connect ${providerName()} to use it. You can add its other models after.`}
          </span>
        </div>
      </Show>
      <Show when={onForm() && context.error}>
        <p role="alert">
          The form could not be loaded.{' '}
          <button type="button" class="btn btn--outline btn--sm" onClick={() => void refetch()}>
            Retry
          </button>
        </p>
      </Show>
      <Show when={onForm() && !context.error && context.latest}>
        <Show keyed when={view()!.id}>
          <ProviderSelectContent
            agentName={context.latest!.agentName}
            providers={context.latest!.providers}
            customProviders={context.latest!.customProviders}
            providerDeepLink={target()}
            customProviderPrefill={target() ? null : (location.state?.prefill ?? CUSTOM_FORM)}
            models={wanted() ? [wanted()!.model] : undefined}
            onUpdate={changed}
            onPollProviders={changed}
            onClose={askClose}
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
                  props.store.reload();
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
