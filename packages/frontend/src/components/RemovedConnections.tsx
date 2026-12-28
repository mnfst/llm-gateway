import { createSignal, Show, type Component } from 'solid-js';
import { Portal } from 'solid-js/web';
import { authLabel } from './AuthBadge.jsx';
import { providerIcon } from './ProviderIcon.jsx';
import { attemptSuccessRate } from '../services/api/analytics.js';
import { eraseConnectionHistory } from '../services/api/store.js';
import {
  markErased,
  removedSummary,
  type RemovedConnection,
} from '../services/connection-reliability.js';
import { formatCost, formatNumber } from '../services/formatters.js';
import { getProvider } from '../services/provider-utils.js';
import { refreshAnalytics } from '../services/sse.js';
import { toast } from '../services/toast-store.js';

const COLUMNS = 7;

const nameOf = (c: RemovedConnection) =>
  c.provider_name ?? getProvider(c.provider)?.name ?? c.provider;

const removedOn = (iso: string) =>
  new Date(iso).toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' });

/**
 * One removed connection in the Provider connections table: greyed, with the
 * day it was removed. Its requests open in the Requests log, and "Erase history"
 * asks before it deletes them.
 */
export const RemovedConnectionRow: Component<{
  connection: RemovedConnection;
  onOpen: (connectionId: string) => void;
}> = (props) => {
  const c = () => props.connection;
  const name = () => nameOf(c());
  const [asking, setAsking] = createSignal(false);
  const rate = () => attemptSuccessRate(c());
  const open = () => props.onOpen(c().id);
  return (
    <tr
      class="data-table__row--removed"
      style="cursor: pointer;"
      tabindex={0}
      onClick={open}
      onKeyDown={(event) => {
        if (event.key !== 'Enter' && event.key !== ' ') return;
        event.preventDefault();
        open();
      }}
    >
      <td>
        <div style="display: flex; align-items: center; gap: 8px;">
          <span style="flex-shrink: 0; display: flex; align-items: center;">
            {providerIcon(c().provider, 20)}
          </span>
          <span style="font-weight: 500;">{name()}</span>
        </div>
      </td>
      <td>{c().label}</td>
      <td>
        <span style="font-size: var(--font-size-xs); font-weight: 500;">
          {authLabel(c().auth_type)}
        </span>
      </td>
      <td>
        <span class="removed-connections__status">
          <span class="removed-connections__badge">Removed {removedOn(c().removed_at)}</span>
          <button
            type="button"
            class="removed-connections__erase"
            aria-label={`Erase the history of ${name()} · ${c().label}`}
            onClick={(event) => {
              event.stopPropagation();
              setAsking(true);
            }}
            onKeyDown={(event) => event.stopPropagation()}
          >
            Erase history
          </button>
        </span>
        <Show when={asking()}>
          <EraseHistoryModal connection={c()} onClose={() => setAsking(false)} />
        </Show>
      </td>
      <td class="rel-col">{formatNumber(c().attempts)}</td>
      <td class="rel-col">{formatNumber(c().attempts - c().succeeded)}</td>
      <td class="rel-col">{rate() == null ? '—' : `${(rate()! * 100).toFixed(1)}%`}</td>
    </tr>
  );
};

/**
 * Asks before the history of a removed connection is erased: its attempts and
 * their costs leave every figure, and nothing brings them back.
 */
export const EraseHistoryModal: Component<{
  connection: RemovedConnection;
  onClose: () => void;
}> = (props) => {
  const [erasing, setErasing] = createSignal(false);
  const title = () => `${nameOf(props.connection)} · ${props.connection.label}`;
  const close = () => {
    if (!erasing()) props.onClose();
  };
  const erase = async () => {
    setErasing(true);
    try {
      await eraseConnectionHistory(props.connection.id);
      toast.success(`The history of ${title()} is erased`);
      markErased(props.connection.id);
      refreshAnalytics();
      props.onClose();
    } catch {
      // fetchMutate has said what went wrong: the question stays open.
      setErasing(false);
    }
  };
  return (
    <Portal>
      <div
        class="modal-overlay"
        onClick={(event) => {
          event.stopPropagation();
          close();
        }}
      >
        <div
          class="modal-card unsaved-modal"
          role="alertdialog"
          aria-modal="true"
          aria-labelledby="erase-history-title"
          aria-describedby="erase-history-desc"
          onClick={(event) => event.stopPropagation()}
          onKeyDown={(event) => {
            event.stopPropagation();
            if (event.key !== 'Escape') return;
            event.preventDefault();
            close();
          }}
        >
          <h2 class="modal-card__title" id="erase-history-title">
            Erase the history of {title()}?
          </h2>
          <p class="modal-card__desc" id="erase-history-desc">
            The requests this connection served, their tokens and their costs leave Requests, the
            Overview and every other figure. This cannot be undone.
          </p>
          <div class="confirm-modal__footer unsaved-modal__footer">
            <span class="unsaved-modal__spacer" />
            <button
              type="button"
              class="btn btn--outline btn--sm"
              ref={(element) => queueMicrotask(() => element.focus())}
              disabled={erasing()}
              onClick={close}
            >
              Cancel
            </button>
            <button
              type="button"
              class="btn btn--danger btn--sm"
              disabled={erasing()}
              onClick={() => void erase()}
            >
              {erasing() ? <span class="spinner" /> : 'Erase history'}
            </button>
          </div>
        </div>
      </div>
    </Portal>
  );
};

/**
 * The line under the table that stands for the removed connections: how many,
 * how many attempts and how much they spent, and a button to show them.
 */
export const RemovedConnectionsToggle: Component<{
  list: readonly RemovedConnection[];
  shown: boolean;
  onToggle: () => void;
}> = (props) => {
  const summary = () => removedSummary(props.list);
  const spent = () => {
    const cost = summary().cost_usd;
    return cost == null ? null : formatCost(cost);
  };
  return (
    <tr class="removed-connections">
      <td colspan={COLUMNS}>
        <span>
          {summary().count} removed connection{summary().count === 1 ? '' : 's'} ·{' '}
          {formatNumber(summary().attempts)} attempt{summary().attempts === 1 ? '' : 's'}
          <Show when={spent()}>{(amount) => <> · {amount()}</>}</Show>
        </span>
        <button
          type="button"
          class="removed-connections__toggle"
          aria-expanded={props.shown}
          onClick={(event) => {
            event.stopPropagation();
            props.onToggle();
          }}
        >
          {props.shown ? 'Hide' : 'Show'}
        </button>
      </td>
    </tr>
  );
};
