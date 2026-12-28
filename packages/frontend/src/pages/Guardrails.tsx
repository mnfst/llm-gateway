import {
  createMemo,
  createResource,
  For,
  Match,
  Switch,
  type Component,
  type Resource,
} from 'solid-js';
import { Meta, Title } from '@solidjs/meta';
import { GUARDRAIL_PROVIDERS, type GuardrailConnection } from 'manifest-shared';
import ErrorState from '../components/ErrorState.jsx';
import GuardrailCatalogCard from '../components/guardrails/GuardrailCatalogCard.jsx';
import GuardrailConnectionList from '../components/guardrails/GuardrailConnectionList.jsx';
import GuardrailPageDialogs, {
  createGuardrailDialogs,
  type GuardrailDialogs,
} from '../components/guardrails/GuardrailPageDialogs.jsx';
import { listGuardrails } from '../services/api/guardrails.js';
import { guardrailConnectedCount, knownGuardrails } from '../services/guardrail-display.js';
import { toast } from '../services/toast-store.js';
import '../styles/analytics-overview.css';
import '../styles/guardrails.css';

const LOAD_FAILED = 'Your guardrails could not be loaded. Check your connection, then try again.';

interface SectionProps {
  /** The connected guardrails this dashboard can show. Empty until they are read. */
  list: GuardrailConnection[];
  dialogs: GuardrailDialogs;
}

const ConnectedSection: Component<
  SectionProps & { state: Resource<unknown>['state']; onRetry: () => void }
> = (props) => (
  <section aria-labelledby="guardrails-connected-title">
    <h2 class="guardrails-section__title" id="guardrails-connected-title">
      Connected
    </h2>
    <Switch
      fallback={
        <GuardrailConnectionList
          connections={props.list}
          onTest={props.dialogs.test}
          onEdit={props.dialogs.edit}
          onRemove={props.dialogs.remove}
        />
      }
    >
      <Match when={props.state === 'errored'}>
        <div class="panel">
          <ErrorState message={LOAD_FAILED} onRetry={props.onRetry} />
        </div>
      </Match>
      <Match when={props.state === 'pending'}>
        <div class="panel guardrails-loading" role="status">
          Loading...
        </div>
      </Match>
    </Switch>
  </section>
);

const AvailableSection: Component<SectionProps> = (props) => (
  <section aria-labelledby="guardrails-available-title">
    <h2 class="guardrails-section__title" id="guardrails-available-title">
      Available
    </h2>
    <ul class="guardrails-grid">
      <For each={GUARDRAIL_PROVIDERS}>
        {(def) => (
          <GuardrailCatalogCard
            def={def}
            connected={guardrailConnectedCount(props.list, def.id)}
            onConnect={props.dialogs.connect}
          />
        )}
      </For>
    </ul>
  </section>
);

const Guardrails: Component = () => {
  const [connections, { refetch }] = createResource(listGuardrails);
  const dialogs = createGuardrailDialogs();
  // Read only once loaded: `latest` then keeps the list on screen while it is
  // read again after a change, where the plain value would blank the page.
  const list = createMemo(() =>
    connections.state === 'ready' || connections.state === 'refreshing'
      ? knownGuardrails(connections.latest ?? [])
      : [],
  );

  /** A change went through: the dialog closes and the list is read again. */
  const changed = (message: string) => {
    dialogs.close();
    toast.success(message);
    void refetch();
  };

  return (
    <div class="container--lg">
      <Title>Guardrails - Manifest</Title>
      <Meta
        name="description"
        content="Connect guardrails that check requests and answers, then use them as steps of a workflow."
      />
      <div class="page-header">
        <div>
          <h1 class="page-header__title">Guardrails</h1>
          <p class="page-header__subtitle">
            Models and services that check a request before it reaches a model, or an answer before
            it reaches your app. Connect one here, then add it as a step in a key's Workflow tab.
          </p>
        </div>
      </div>
      <ConnectedSection
        list={list()}
        dialogs={dialogs}
        state={connections.state}
        onRetry={() => void refetch()}
      />
      <AvailableSection list={list()} dialogs={dialogs} />
      <GuardrailPageDialogs dialogs={dialogs} onChanged={changed} />
    </div>
  );
};

export default Guardrails;
