import { Show, type Component } from 'solid-js';
import { authLabel } from './AuthBadge.jsx';
import { providerIcon } from './ProviderIcon.jsx';
import { attemptSuccessRate } from '../services/api/analytics.js';
import { removedSummary, type RemovedConnection } from '../services/connection-reliability.js';
import { formatCost, formatNumber } from '../services/formatters.js';
import { getProvider } from '../services/provider-utils.js';

const COLUMNS = 7;

const removedOn = (iso: string) =>
  new Date(iso).toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' });

/**
 * One removed connection in the Provider connections table: greyed, with the
 * day it was removed. Its requests open in the Requests log.
 */
export const RemovedConnectionRow: Component<{
  connection: RemovedConnection;
  onOpen: (connectionId: string) => void;
}> = (props) => {
  const c = () => props.connection;
  const name = () => c().provider_name ?? getProvider(c().provider)?.name ?? c().provider;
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
        <span class="removed-connections__badge">Removed {removedOn(c().removed_at)}</span>
      </td>
      <td class="rel-col">{formatNumber(c().attempts)}</td>
      <td class="rel-col">{formatNumber(c().attempts - c().succeeded)}</td>
      <td class="rel-col">{rate() == null ? '—' : `${(rate()! * 100).toFixed(1)}%`}</td>
    </tr>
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
