import { A } from '@solidjs/router';
import { createEffect, createSignal, on, Show, type Component } from 'solid-js';
import type { ConnectionUsage } from 'manifest-shared';
import {
  disconnectConnection,
  refreshConnectionModels,
  renameConnection,
} from '../../services/api/routing.js';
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
  onRemoved: () => void;
  onClose: () => void;
}

/** The connection the list is filtered on: its state, its usage and what can be done with it. */
const ConnectionBand: Component<ConnectionBandProps> = (props) => {
  const [mode, setMode] = createSignal<'view' | 'rename' | 'remove'>('view');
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
      ? `${((props.usage.succeeded / props.usage.attempts) * 100).toFixed(1)}% succeeded`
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
  const refresh = () =>
    run(() => refreshConnectionModels(props.connection.id), 'Models refreshed', props.onChanged);
  const remove = () => {
    const { provider, label, authType } = props.connection;
    void run(
      () => disconnectConnection(provider, authType, label),
      'Connection removed',
      props.onRemoved,
    );
  };

  return (
    <section
      class="connection-band"
      aria-label={`${props.connection.name} · ${props.connection.label}`}
    >
      <div class="connection-band__head">
        <ProviderLogo id={props.connection.logoId} name={props.connection.name} size={24} />
        <Show
          when={mode() === 'rename'}
          fallback={
            <div class="connection-band__names">
              <strong>
                {props.connection.name} · {props.connection.label}
              </strong>
              <span class="connection-band__facts">
                {CONNECTION_GROUP_LABELS[props.connection.authType]}
                {props.connection.custom ? ' · Custom' : ''} · {modelsText()}
                <Show when={props.connection.modelsFetchedAt}>
                  {(at) => <>, list read {formatTimeAgo(at())}</>}
                </Show>
              </span>
            </div>
          }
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
          class="btn btn--ghost btn--sm connection-band__close"
          onClick={props.onClose}
        >
          Show all
        </button>
      </div>

      <Show when={problem()}>
        {(found) => (
          <p class="connection-band__problem" role="status">
            ⚠ {problemText(found(), props.connection)}
          </p>
        )}
      </Show>

      <div class="connection-band__foot">
        <span class="connection-band__facts">
          <Show when={!props.usageLoading} fallback="Reading usage…">
            <Show when={props.usage} fallback="No request in the last 30 days">
              {(usage) => (
                <>
                  <strong>{usageSummary([usage()])}</strong> in 30 days ·{' '}
                  {usage().attempts === 1
                    ? '1 attempt'
                    : `${formatNumber(usage().attempts)} attempts`}
                  <Show when={successRate()}>{(rate) => <> · {rate()}</>}</Show> · last used{' '}
                  {formatTimeAgo(usage().last_used_at)}
                </>
              )}
            </Show>
          </Show>
        </span>
        <Show
          when={mode() === 'remove'}
          fallback={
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
                <button
                  type="button"
                  class="btn btn--outline btn--sm"
                  onClick={props.onChooseModels}
                >
                  Choose models
                </button>
              </Show>
              <Show when={props.connection.active && !props.connection.custom}>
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
              <button
                type="button"
                class="btn btn--outline btn--sm"
                onClick={() => setMode('remove')}
              >
                Remove
              </button>
              <A class="btn btn--ghost btn--sm" href={`/models/connections/${props.connection.id}`}>
                Details
              </A>
            </span>
          }
        >
          <span class="connection-band__actions" role="group" aria-label="Remove this connection">
            <span>Remove this connection?</span>
            <button
              type="button"
              class="btn btn--danger btn--sm"
              disabled={busy()}
              onClick={remove}
            >
              Remove
            </button>
            <button type="button" class="btn btn--ghost btn--sm" onClick={() => setMode('view')}>
              Keep it
            </button>
          </span>
        </Show>
      </div>
    </section>
  );
};

export default ConnectionBand;
