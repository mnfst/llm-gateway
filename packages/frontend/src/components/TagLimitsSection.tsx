import {
  createEffect,
  createResource,
  createSignal,
  onCleanup,
  Show,
  type Component,
} from 'solid-js';
import { formatTag } from 'manifest-shared';
import LimitRuleModal, { type LimitRuleData } from './LimitRuleModal.js';
import LimitRuleTable from './LimitRuleTable.js';
import LimitHistoryTable from './LimitHistoryTable.js';
import ErrorState from './ErrorState.jsx';
import { errorMessage } from './TagPageParts.jsx';
import { KebabMenu, DeleteRuleModal } from './LimitModals.js';
import { toast } from '../services/toast-store.js';
import { checkEmailConfigured, checkIsSelfHosted } from '../services/setup-status.js';
import {
  createNotificationRule,
  deleteNotificationRule,
  getEmailProvider,
  getNotificationLogs,
  getNotificationRules,
  updateNotificationRule,
  type NotificationRule,
} from '../services/api.js';

interface Props {
  tagName: string;
  tagValue: string;
}

/**
 * The Limits section of a tag page (C6): the limits that count every request
 * that carried this pair, from any key, with "Create rule" and the history of
 * their alerts and blocks. It reuses the key Limits tab's table, menu and modal.
 */
const TagLimitsSection: Component<Props> = (props) => {
  const tagPair = () => ({ tagName: props.tagName, tagValue: props.tagValue });
  const [rules, { refetch: refetchRules }] = createResource(tagPair, getNotificationRules);
  const [logs] = createResource(tagPair, getNotificationLogs);
  const [isSelfHosted] = createResource(checkIsSelfHosted);
  const [emailConfigured] = createResource(checkEmailConfigured);
  const [emailProvider] = createResource(
    () => (isSelfHosted() === true ? true : undefined),
    getEmailProvider,
  );
  // Cloud always has a sender; self-hosted needs a saved or configured one.
  const hasProvider = () =>
    isSelfHosted() !== true ||
    (!emailProvider.error && !!emailProvider()) ||
    emailConfigured() === true;
  const ruleList = () => (rules.error ? [] : rules());
  const rulesError = () => !!rules.error;
  const logList = () => (logs.error ? [] : (logs() ?? []));

  const [showModal, setShowModal] = createSignal(false);
  const [editRule, setEditRule] = createSignal<NotificationRule | null>(null);
  const [openMenuId, setOpenMenuId] = createSignal<string | null>(null);
  const [menuPos, setMenuPos] = createSignal({ top: 0, left: 0 });
  const [deleteTarget, setDeleteTarget] = createSignal<NotificationRule | null>(null);
  const [deleteConfirmed, setDeleteConfirmed] = createSignal(false);
  const [deleting, setDeleting] = createSignal(false);

  const closeMenu = () => setOpenMenuId(null);
  // The button of a rule opens and closes its own menu.
  const handleClickOutside = (e: MouseEvent) => {
    if (!(e.target as Element).closest('.rule-menu__btn')) closeMenu();
  };
  createEffect(() => {
    if (openMenuId() === null) return;
    document.addEventListener('click', handleClickOutside);
    onCleanup(() => document.removeEventListener('click', handleClickOutside));
  });

  const toggleMenu = (ruleId: string, e: MouseEvent) => {
    e.stopPropagation();
    if (openMenuId() === ruleId) {
      closeMenu();
      return;
    }
    const rect = (e.currentTarget as HTMLElement).getBoundingClientRect();
    setMenuPos({ top: rect.bottom + 4, left: rect.right });
    setOpenMenuId(ruleId);
  };

  const handleSave = async (data: LimitRuleData) => {
    const editing = editRule();
    try {
      if (editing) {
        await updateNotificationRule(editing.id, { ...data });
        toast.success('Limit updated');
      } else {
        await createNotificationRule({
          tag_name: props.tagName,
          tag_value: props.tagValue,
          ...data,
        });
        toast.success('Limit created');
      }
    } catch {
      // error toast from fetchMutate; the dialog stays open with the form as typed
      return false;
    }
    setShowModal(false);
    setEditRule(null);
    // A failed reload shows in the table; the rule itself was saved.
    await Promise.resolve(refetchRules()).catch(() => undefined);
    return true;
  };

  const handleDelete = async () => {
    const target = deleteTarget()!;
    setDeleting(true);
    try {
      await deleteNotificationRule(target.id);
      toast.success('Limit deleted');
      // A failed reload shows in the table; the rule itself was deleted.
      await Promise.resolve(refetchRules()).catch(() => undefined);
    } catch {
      // error toast from fetchMutate
    } finally {
      setDeleting(false);
    }
    setDeleteTarget(null);
    setDeleteConfirmed(false);
  };

  return (
    <section class="tag-page__limits" data-testid="tag-limits">
      <div class="tag-page__limits-header">
        <div>
          <h2 class="tag-page__section-title">Limits</h2>
          <p class="tag-page__section-desc">
            A limit on {formatTag(props.tagName, props.tagValue)} counts every request that carries
            it, from any key.
          </p>
        </div>
        <button
          class="btn btn--primary btn--sm"
          onClick={() => {
            setEditRule(null);
            setShowModal(true);
          }}
        >
          {/* Same button as the key's Limits tab, which opens the same dialog */}
          <svg
            width="14"
            height="14"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            stroke-width="2"
            stroke-linecap="round"
            stroke-linejoin="round"
            aria-hidden="true"
          >
            <line x1="12" y1="5" x2="12" y2="19" />
            <line x1="5" y1="12" x2="19" y2="12" />
          </svg>
          Create rule
        </button>
      </div>

      <Show
        when={!rulesError()}
        fallback={
          <div class="panel">
            <div class="panel__title">Rules</div>
            <ErrorState
              title="Could not load the limits"
              message={errorMessage(rules.error)}
              onRetry={() => void refetchRules()}
            />
          </div>
        }
      >
        <LimitRuleTable
          rules={ruleList()}
          loading={rules.loading}
          hasProvider={hasProvider()}
          onToggleMenu={toggleMenu}
        />
      </Show>

      <Show when={logList().length > 0}>
        <div style="margin-top: var(--gap-lg);">
          <LimitHistoryTable logs={logList()} loading={false} />
        </div>
      </Show>

      <KebabMenu
        openMenuId={openMenuId()}
        menuPos={menuPos()}
        rules={ruleList() ?? []}
        onEdit={(rule) => {
          closeMenu();
          setEditRule(rule);
          setShowModal(true);
        }}
        onDelete={(rule) => {
          closeMenu();
          setDeleteTarget(rule);
          setDeleteConfirmed(false);
        }}
      />

      <DeleteRuleModal
        target={deleteTarget()}
        confirmed={deleteConfirmed()}
        deleting={deleting()}
        onConfirmChange={setDeleteConfirmed}
        onCancel={() => {
          setDeleteTarget(null);
          setDeleteConfirmed(false);
        }}
        onDelete={handleDelete}
      />

      <LimitRuleModal
        open={showModal()}
        onClose={() => {
          setShowModal(false);
          setEditRule(null);
        }}
        onSave={handleSave}
        hasProvider={hasProvider()}
        defaultPeriod="month"
        description={`This limit counts every request that carries ${formatTag(props.tagName, props.tagValue)}, from any key.`}
        editData={
          editRule()
            ? {
                metric_type: editRule()!.metric_type,
                threshold: Number(editRule()!.threshold),
                period: editRule()!.period,
                action: editRule()!.action,
              }
            : null
        }
      />
    </section>
  );
};

export default TagLimitsSection;
