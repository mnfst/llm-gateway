import { createResource, For, Show, type Component } from 'solid-js';
import TagChip from './TagChip.js';
import { formatThreshold, PERIOD_LABELS } from './LimitRuleTable.js';
import { tagPagePath } from '../services/tag-filters.js';
import { getKeyTagRules, type NotificationRule } from '../services/api.js';

/** "Alert" for an email-only rule, "Block" for a rule that blocks requests. */
export function limitActionName(action: NotificationRule['action']): string {
  return action === 'notify' ? 'Alert' : 'Block';
}

/**
 * The tag limits that can block a key's requests, read-only on the key's
 * Limits tab. Each one lives on its tag page, where it is edited.
 */
const KeyTagLimitsPanel: Component<{ agentName: string }> = (props) => {
  const [rules] = createResource(() => props.agentName, getKeyTagRules);
  const tagRules = () => (rules.error ? [] : (rules() ?? []));

  return (
    <>
      {/* A failed read is not "no tag limit": a tag limit may still block this key. */}
      <Show when={rules.error}>
        <div class="panel" style="margin-top: var(--gap-lg);" data-testid="key-tag-limits-error">
          <div class="panel__title">Tag limits</div>
          <p class="key-tag-limits__desc" role="alert">
            Could not load the tag limits that apply to this key. Reload the page to try again.
          </p>
        </div>
      </Show>
      <Show when={tagRules().length > 0}>
        <div class="panel" style="margin-top: var(--gap-lg);" data-testid="key-tag-limits">
          <div class="panel__title">Tag limits</div>
          <p class="key-tag-limits__desc">
            These limits count every request that carries the tag, from any key. Edit them on the
            tag page.
          </p>
          <table class="notif-table notif-table--flush">
            <thead>
              <tr>
                <th>Tag</th>
                <th>Threshold</th>
                <th>Action</th>
                <th>Triggered</th>
                <th style="text-align: right;">Tag page</th>
              </tr>
            </thead>
            <tbody>
              <For each={tagRules()}>
                {(rule) => (
                  <tr classList={{ 'notif-table__row--disabled': !rule.is_active }}>
                    <td>
                      <TagChip name={rule.tag_name!} value={rule.tag_value!} />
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
                      <a class="view-more-link" href={tagPagePath(rule.tag_name!, rule.tag_value!)}>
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
    </>
  );
};

export default KeyTagLimitsPanel;
