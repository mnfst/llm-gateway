import { A } from '@solidjs/router';
import { createEffect, createSignal, For, on, Show, type Component } from 'solid-js';
import type { ConnectionUsage } from 'manifest-shared';
import { refreshConnectionModels, renameConnection } from '../../services/api/routing.js';
import { modelsFromCatalog } from '../../services/provider-catalog-store.js';
import {
  CONNECTION_GROUP_LABELS,
  connectionProblem,
  problemText,
  type Connection,
} from '../../services/connections.js';
import { formatNumber, formatTimeAgo } from '../../services/formatters.js';
import { usageSummary } from '../../services/store-view.js';
import { toast } from '../../services/toast-store.js';
import ProviderLogo from './ProviderLogo.jsx';
import { signsIn } from './SignInAgain.jsx';

export interface ConnectionBandProps {
  connection: Connection;
  usage: ConnectionUsage | undefined;
  usageLoading: boolean;
  /** Replace the key, sign in again, or edit a custom provider. */
  onRepair: () => void;
  onChooseModels: () => void;
  onChanged: () => void;
  /** Opens the removal, which first settles the routes that use the connection. */
  onRemove: () => void;
  onClose: () => void;
}

/** The connection the list is filtered on: its state, its usage and what can be done with it. */
const ConnectionBand: Component<ConnectionBandProps> = (props) => {
  const [mode, setMode] = createSignal<'view' | 'rename'>('view');
  const [name, setName] = createSignal('');
  const [busy, setBusy] = createSignal(false);
  createEffect(
    on(
      () => props.connection.id,
      () => setMode('view'),
    ),
  );

  const problem = () => connectionProblem(props.connection, props.usage);
  const successRate = () =>
    props.usage && props.usage.attempts > 0
      ? `${((props.usage.succeeded / props.usage.attempts) * 100).toFixed(1)}%`
      : null;
  const repairLabel = () => {
    if (props.connection.custom) return 'Edit';
    if (!props.connection.active) return 'Reconnect';
    if (signsIn(props.connection)) return 'Sign in again';
    return props.connection.authType === 'local' ? 'Edit' : 'Replace key';
  };

  /** A failed call has already said why in a toast. */
  const run = async (call: () => Promise<unknown>, done: string, after: () => void) => {
    setBusy(true);
    try {
      await call();
      toast.success(done);
      setMode('view');
      after();
    } catch {
      // Nothing changed: the band stays as it is.
    } finally {
      setBusy(false);
    }
  };
  const modelsText = () => {
    const { modelCount, activeModelCount, newModelCount } = props.connection;
    const all = modelCount === 1 ? '1 model' : `${modelCount} models`;
    if (activeModelCount === modelCount) return all;
    const chosen = `${activeModelCount} of ${all} active`;
    return newModelCount > 0 ? `${chosen}, ${newModelCount} new` : chosen;
  };
  /** Every fact with its name, so a bare value never has to be guessed. */
  const facts = (): Array<{ label: string; value: string }> => {
    const { connection, usage } = props;
    const paidBy = CONNECTION_GROUP_LABELS[connection.authType];
    const list: Array<{ label: string; value: string }> = [
      { label: 'Connection name', value: connection.label },
      { label: 'Paid by', value: connection.custom ? `${paidBy}, custom provider` : paidBy },
      { label: 'Models', value: modelsText() },
    ];
    if (connection.modelsFetchedAt) {
      list.push({ label: 'List read', value: formatTimeAgo(connection.modelsFetchedAt) ?? '—' });
    }
    const spent = connection.authType === 'api_key' ? 'Cost over 30 days' : 'Tokens over 30 days';
    if (props.usageLoading) return [...list, { label: spent, value: 'Reading…' }];
    if (!usage) return [...list, { label: 'Requests over 30 days', value: 'None' }];
    return [
      ...list,
      {
        label: spent,
        value:
          connection.authType === 'api_key' ? usageSummary([usage]) : formatNumber(usage.tokens),
      },
      { label: 'Attempts', value: formatNumber(usage.attempts) },
      ...(successRate() ? [{ label: 'Succeeded', value: successRate()! }] : []),
      { label: 'Last used', value: formatTimeAgo(usage.last_used_at) ?? '—' },
    ];
  };
  const rename = (event: SubmitEvent) => {
    event.preventDefault();
    const { provider, label, authType } = props.connection;
    const next = name().trim();
    if (!next || next === label) {
      setMode('view');
      return;
    }
    void run(
      () => renameConnection(provider, label, next, authType),
      'Connection renamed',
      props.onChanged,
    );
  };
  /** Manifest's catalog fills some lists itself: those have nothing to refresh. */
  const refreshable = () =>
    props.connection.active &&
    !props.connection.custom &&
    !modelsFromCatalog(props.connection.provider, props.connection.authType);
  const refresh = () =>
    run(() => refreshConnectionModels(props.connection.id), 'Models refreshed', props.onChanged);

  return (
    <section
      class="connection-band"
      aria-label={`${props.connection.name} · ${props.connection.label}`}
    >
      <div class="connection-band__head">
        <ProviderLogo id={props.connection.logoId} name={props.connection.name} size={24} />
        <Show
          when={mode() === 'rename'}
          fallback={<strong class="connection-band__name">{props.connection.name}</strong>}
        >
          <form class="connection-band__rename" onSubmit={rename}>
            <input
              type="text"
              class="store-page__search"
              aria-label="Connection name"
              maxlength="50"
              value={name()}
              ref={(element) => queueMicrotask(() => element.focus())}
              onInput={(event) => setName(event.currentTarget.value)}
            />
            <button type="submit" class="btn btn--primary btn--sm" disabled={busy()}>
              Save
            </button>
            <button type="button" class="btn btn--ghost btn--sm" onClick={() => setMode('view')}>
              Cancel
            </button>
          </form>
        </Show>
        <button
          type="button"
          class="side-panel__icon connection-band__close"
          aria-label={`Close ${props.connection.name}`}
          title="Close. The list goes back to every provider."
          onClick={props.onClose}
        >
          <svg
            width="16"
            height="16"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            stroke-width="2"
            stroke-linecap="round"
            aria-hidden="true"
          >
            <path d="M18 6 6 18M6 6l12 12" />
          </svg>
        </button>
      </div>

      <Show when={problem()}>
        {(found) => (
          <p class="connection-band__problem" role="status">
            ⚠ {problemText(found(), props.connection)}
          </p>
        )}
      </Show>

      <dl class="connection-band__facts">
        <For each={facts()}>
          {(fact) => (
            <div>
              <dt>{fact.label}</dt>
              <dd>{fact.value}</dd>
            </div>
          )}
        </For>
      </dl>

      <div class="connection-band__foot">
        <span class="connection-band__actions">
          <button
            type="button"
            class="btn btn--sm"
            classList={{
              'btn--primary': problem() === 'refused' || problem() === 'disconnected',
              'btn--outline': problem() !== 'refused' && problem() !== 'disconnected',
            }}
            onClick={props.onRepair}
          >
            {repairLabel()}
          </button>
          <Show when={props.connection.active && props.connection.modelCount > 0}>
            <button type="button" class="btn btn--outline btn--sm" onClick={props.onChooseModels}>
              Choose models
            </button>
          </Show>
          <Show when={refreshable()}>
            <button
              type="button"
              class="btn btn--outline btn--sm"
              disabled={busy()}
              onClick={() => void refresh()}
            >
              Refresh models
            </button>
          </Show>
          <button
            type="button"
            class="btn btn--outline btn--sm"
            onClick={() => {
              setName(props.connection.label);
              setMode('rename');
            }}
          >
            Rename
          </button>
          <button type="button" class="btn btn--outline btn--sm" onClick={props.onRemove}>
            Remove
          </button>
          <A class="btn btn--ghost btn--sm" href={`/models/connections/${props.connection.id}`}>
            Details
          </A>
        </span>
      </div>
    </section>
  );
};

export default ConnectionBand;
