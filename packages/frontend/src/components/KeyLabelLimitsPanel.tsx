import { createResource, For, Show, type Component } from 'solid-js';
import LabelChip from './LabelChip.js';
import { formatThreshold, PERIOD_LABELS } from './LimitRuleTable.js';
import { labelPagePath } from '../services/label-filters.js';
import { getKeyLabelRules, type NotificationRule } from '../services/api.js';

/** "Alert" for an email-only rule, "Block" for a rule that blocks requests. */
export function limitActionName(action: NotificationRule['action']): string {
  return action === 'notify' ? 'Alert' : 'Block';
}

/**
 * The label limits that can block a key's requests, read-only on the key's
 * Limits tab. Each one lives on its label page, where it is edited.
 */
const KeyLabelLimitsPanel: Component<{ agentName: string }> = (props) => {
  const [rules] = createResource(() => props.agentName, getKeyLabelRules);
  const labelRules = () => (rules.error ? [] : (rules() ?? []));

  return (
    <Show when={labelRules().length > 0}>
      <div class="panel" style="margin-top: var(--gap-lg);" data-testid="key-label-limits">
        <div class="panel__title">Label limits</div>
        <p class="key-label-limits__desc">
          These limits count every request that carries the label, from any key. Edit them on the
          label page.
        </p>
        <table class="notif-table notif-table--flush">
          <thead>
            <tr>
              <th>Label</th>
              <th>Threshold</th>
              <th>Action</th>
              <th>Triggered</th>
              <th style="text-align: right;">Label page</th>
            </tr>
          </thead>
          <tbody>
            <For each={labelRules()}>
              {(rule) => (
                <tr classList={{ 'notif-table__row--disabled': !rule.is_active }}>
                  <td>
                    <LabelChip name={rule.label_name!} value={rule.label_value!} />
                  </td>
                  <td>
                    <span class="notif-table__mono">{formatThreshold(rule)}</span>{' '}
                    <span class="notif-table__period">
                      {(PERIOD_LABELS[rule.period] ?? rule.period).toLowerCase()}
                    </span>
                  </td>
                  <td>{limitActionName(rule.action)}</td>
                  <td class="notif-table__mono">{rule.trigger_count ?? 0}</td>
                  <td style="text-align: right;">
                    <a
                      class="view-more-link"
                      href={labelPagePath(rule.label_name!, rule.label_value!)}
                    >
                      Open
                    </a>
                  </td>
                </tr>
              )}
            </For>
          </tbody>
        </table>
      </div>
    </Show>
  );
};

export default KeyLabelLimitsPanel;
