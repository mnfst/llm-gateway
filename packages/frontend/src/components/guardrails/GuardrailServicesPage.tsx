import { createMemo, createResource, For, Match, Switch, type Component } from 'solid-js';
import { Meta, Title } from '@solidjs/meta';
import type { GuardrailConnection } from 'manifest-shared';
import { listGuardrails } from '../../services/api/guardrails.js';
import {
  guardrailConnectedCount,
  guardrailConnectionsOfKind,
  guardrailSections,
  type GuardrailSection,
  type GuardrailServiceKind,
} from '../../services/guardrail-display.js';
import { toast } from '../../services/toast-store.js';
import ErrorState from '../ErrorState.jsx';
import SkeletonRows from '../SkeletonRows.jsx';
import GuardrailCatalogCard from './GuardrailCatalogCard.jsx';
import GuardrailConnectionList, { GuardrailConnectionHead } from './GuardrailConnectionList.jsx';
import GuardrailPageDialogs, {
  createGuardrailDialogs,
  type GuardrailDialogs,
} from './GuardrailPageDialogs.jsx';
import '../../styles/analytics-overview.css';
import '../../styles/routing-providers.css';
import '../../styles/guardrails.css';

interface PageCopy {
  title: string;
  description: string;
  heading: string;
  subtitle: string;
  connectedHeading: string;
  emptyTitle: string;
  loadFailed: string;
}

const PAGE_COPY: Record<GuardrailServiceKind, PageCopy> = {
  guardrail: {
    title: 'Guardrails - Manifest',
    description:
      'Connect guardrails that check requests and answers, then use them as steps of a workflow.',
    heading: 'Guardrails',
    subtitle:
      "Models and services that check a request before it reaches a model, or an answer before it reaches your app. Connect one here, then add it as a step in a key's Workflow tab.",
    connectedHeading: 'My guardrail connections',
    emptyTitle: 'No guardrail connected yet',
    loadFailed: 'Your guardrails could not be loaded. Check your connection, then try again.',
  },
  decision: {
    title: 'Decision models - Manifest',
    description:
      'Connect decision models that answer a question about a text, then use them in the Decision steps of a workflow.',
    heading: 'Decision models',
    subtitle:
      "A decision model answers a question about a text, yes or no or one choice in a list, and says how sure it is. Connect one here: the Decision step of a key's workflow uses it.",
    connectedHeading: 'My decision model connections',
    emptyTitle: 'No decision model connected yet',
    loadFailed: 'Your decision models could not be loaded. Check your connection, then try again.',
  },
};

interface ConnectedProps {
  kind: GuardrailServiceKind;
  copy: PageCopy;
  /** `pending` until the list is first read, `errored` when it could not be. */
  state: string;
  list: GuardrailConnection[];
  dialogs: GuardrailDialogs;
  onRetry: () => void;
}

/** The rows drawn while the connections are read. */
const ConnectionsSkeleton: Component<{ kind: GuardrailServiceKind }> = (props) => (
  <div
    class="panel connections-panel guardrails-connections"
    role="status"
    aria-label="Loading connections"
  >
    <table class="data-table">
      <GuardrailConnectionHead kind={props.kind} />
      <tbody>
        <SkeletonRows
          rows={2}
          widths={['70%', '70%', '70%', '48px', '60%', '32px']}
          lineHeight="2rem"
        />
      </tbody>
    </table>
  </div>
);

/** The connections of the account, above the catalogue as on the provider pages. */
const ConnectedSection: Component<ConnectedProps> = (props) => (
  <section aria-labelledby="guardrails-connected-title">
    <h2 class="guardrails-section__title" id="guardrails-connected-title">
      {props.copy.connectedHeading}
    </h2>
    <Switch
      fallback={
        <GuardrailConnectionList
          kind={props.kind}
          connections={props.list}
          onTest={props.dialogs.test}
          onEdit={props.dialogs.edit}
          onRemove={props.dialogs.remove}
        />
      }
    >
      <Match when={props.state === 'errored'}>
        <div class="panel guardrails-connections">
          <ErrorState message={props.copy.loadFailed} onRetry={props.onRetry} />
        </div>
      </Match>
      <Match when={props.state === 'pending'}>
        <ConnectionsSkeleton kind={props.kind} />
      </Match>
      <Match when={props.list.length === 0}>
        <div class="panel guardrails-connections guardrails-empty">
          <div class="guardrails-empty__title">{props.copy.emptyTitle}</div>
          <p>Connect one from the list below.</p>
        </div>
      </Match>
    </Switch>
  </section>
);

interface CatalogProps {
  section: GuardrailSection;
  list: GuardrailConnection[];
  dialogs: GuardrailDialogs;
}

/** One titled group of services: what the group is for, then a card per service. */
const CatalogSection: Component<CatalogProps> = (props) => {
  const titleId = () => `guardrails-section-${props.section.id}`;
  return (
    <section class="guardrails-section" aria-labelledby={titleId()}>
      <h2 class="guardrails-section__title" id={titleId()}>
        {props.section.title}
      </h2>
      <p class="guardrails-section__desc">{props.section.description}</p>
      <ul class="guardrails-grid">
        <For each={props.section.services}>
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
};

/**
 * The page of a kind of service from the market, laid out like a provider
 * page: the connections of the account, then the services that can be
 * connected. The Guardrails page groups them by category.
 */
const GuardrailServicesPage: Component<{ kind: GuardrailServiceKind }> = (props) => {
  // A page is mounted for one kind and never switches.
  const kind = props.kind;
  const copy = PAGE_COPY[kind];
  const [connections, { refetch }] = createResource(listGuardrails);
  const dialogs = createGuardrailDialogs();
  // Read only once loaded: `latest` then keeps the list on screen while it is
  // read again after a change, where the plain value would blank the page.
  const list = createMemo(() =>
    connections.state === 'ready' || connections.state === 'refreshing'
      ? guardrailConnectionsOfKind(connections.latest ?? [], kind)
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
      <Title>{copy.title}</Title>
      <Meta name="description" content={copy.description} />
      <div class="page-header guardrails-header">
        <div>
          <h1 class="page-header__title">{copy.heading}</h1>
          <p class="page-header__subtitle">{copy.subtitle}</p>
        </div>
      </div>
      <ConnectedSection
        kind={kind}
        copy={copy}
        state={connections.state}
        list={list()}
        dialogs={dialogs}
        onRetry={() => void refetch()}
      />
      <For each={guardrailSections(kind)}>
        {(section) => <CatalogSection section={section} list={list()} dialogs={dialogs} />}
      </For>
      <GuardrailPageDialogs dialogs={dialogs} onChanged={changed} />
    </div>
  );
};

export default GuardrailServicesPage;
