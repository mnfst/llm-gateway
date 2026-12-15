import { createResource, createSignal, onCleanup, Show, type Component } from 'solid-js';
import { formatLabel } from 'manifest-shared';
import LimitRuleModal, { type LimitRuleData } from './LimitRuleModal.js';
import LimitRuleTable from './LimitRuleTable.js';
import LimitHistoryTable from './LimitHistoryTable.js';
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
  labelName: string;
  labelValue: string;
}

/**
 * The Limits section of a label page (C6): the limits that count every request
 * that carried this pair, from any key, with "Add a limit" and the history of
 * their alerts and blocks. It reuses the key Limits tab's table, menu and modal.
 */
const LabelLimitsSection: Component<Props> = (props) => {
  const labelPair = () => ({ labelName: props.labelName, labelValue: props.labelValue });
  const [rules, { refetch: refetchRules }] = createResource(labelPair, getNotificationRules);
  const [logs] = createResource(labelPair, getNotificationLogs);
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
  const logList = () => (logs.error ? [] : (logs() ?? []));

  const [showModal, setShowModal] = createSignal(false);
  const [editRule, setEditRule] = createSignal<NotificationRule | null>(null);
  const [openMenuId, setOpenMenuId] = createSignal<string | null>(null);
  const [menuPos, setMenuPos] = createSignal({ top: 0, left: 0 });
  const [deleteTarget, setDeleteTarget] = createSignal<NotificationRule | null>(null);
  const [deleteConfirmed, setDeleteConfirmed] = createSignal(false);
  const [deleting, setDeleting] = createSignal(false);

  const closeMenu = () => setOpenMenuId(null);
  const handleDocClick = () => closeMenu();
  onCleanup(() => document.removeEventListener('click', handleDocClick));

  const toggleMenu = (ruleId: string, e: MouseEvent) => {
    e.stopPropagation();
    if (openMenuId() === ruleId) {
      closeMenu();
      return;
    }
    const rect = (e.currentTarget as HTMLElement).getBoundingClientRect();
    setMenuPos({ top: rect.bottom + 4, left: rect.right });
    setOpenMenuId(ruleId);
    setTimeout(() => document.addEventListener('click', handleDocClick, { once: true }), 0);
  };

  const handleSave = async (data: LimitRuleData) => {
    const editing = editRule();
    try {
      if (editing) {
        await updateNotificationRule(editing.id, { ...data });
        toast.success('Limit updated');
      } else {
        await createNotificationRule({
          label_name: props.labelName,
          label_value: props.labelValue,
          ...data,
        });
        toast.success('Limit created');
      }
      await refetchRules();
      setShowModal(false);
      setEditRule(null);
    } catch {
      // error toast from fetchMutate
    }
  };

  const handleDelete = async () => {
    const target = deleteTarget()!;
    setDeleting(true);
    try {
      await deleteNotificationRule(target.id);
      await refetchRules();
      toast.success('Limit deleted');
    } catch {
      // error toast from fetchMutate
    } finally {
      setDeleting(false);
    }
    setDeleteTarget(null);
    setDeleteConfirmed(false);
  };

  return (
    <section class="label-page__limits" data-testid="label-limits">
      <div class="label-page__limits-header">
        <div>
          <h2 class="label-page__section-title">Limits</h2>
          <p class="label-page__section-desc">
            A limit on {formatLabel(props.labelName, props.labelValue)} counts every request that
            carries it, from any key.
          </p>
        </div>
        <button
          class="btn btn--primary btn--sm"
          onClick={() => {
            setEditRule(null);
            setShowModal(true);
          }}
        >
          Add a limit
        </button>
      </div>

      <LimitRuleTable
        rules={ruleList()}
        loading={rules.loading}
        hasProvider={hasProvider()}
        onToggleMenu={toggleMenu}
      />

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
        description={`This limit counts every request that carries ${formatLabel(props.labelName, props.labelValue)}, from any key.`}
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

export default LabelLimitsSection;
