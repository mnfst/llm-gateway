import { createResource, createSignal, Show, type Component } from 'solid-js';
import { withoutConnection } from 'manifest-shared';
import { getModelUses, removeConnection } from '../../services/api/store.js';
import { connectionTitle } from '../../services/connections.js';
import { createModelImpact, issuesLabel } from '../../services/model-impact.js';
import type { Panel } from '../../services/panel.js';
import type { StoreData } from '../../services/store-data.js';
import { toast } from '../../services/toast-store.js';
import SidePanel from '../ui/SidePanel.jsx';
import FixIssues, { ImpactWarning } from './FixIssues.jsx';

/**
 * Removes a connection, in the right panel: `?panel=remove:<connection>`. When
 * keys still route to it, their uses are listed with a replacement first, the
 * way a change of models is.
 */
const RemoveConnectionPanel: Component<{
  store: StoreData;
  panel: Panel;
  onRemoved: () => void;
}> = (props) => {
  const id = () => {
    const current = props.panel.view();
    return current?.kind === 'remove' ? current.id : null;
  };
  const connection = () => props.store.connections().find((found) => found.id === id());
  const title = () => {
    const found = connection();
    return found ? `Remove ${connectionTitle(found, props.store.connections())}` : 'Remove';
  };
  const [uses] = createResource(id, () => getModelUses({}).catch(() => undefined));
  const known = () => (uses.error ? undefined : uses());
  const impact = createModelImpact(known, () => {
    const all = known();
    const current = id();
    return all && current ? withoutConnection(all, current) : undefined;
  });
  const [fixing, setFixing] = createSignal(false);
  const [busy, setBusy] = createSignal(false);

  const fixed = () => {
    impact.review();
    setFixing(false);
  };
  const remove = async () => {
    const current = id();
    if (!current) return;
    setBusy(true);
    try {
      const result = await removeConnection(current, impact.fix());
      const replaced = result.changes.length;
      toast.success(
        replaced
          ? `Connection removed · ${replaced} ${replaced === 1 ? 'use' : 'uses'} replaced`
          : 'Connection removed',
      );
      impact.reset();
      setFixing(false);
      props.panel.close();
      props.onRemoved();
    } catch {
      // The request already said why. Nothing was removed.
    } finally {
      setBusy(false);
    }
  };

  return (
    <SidePanel
      open={id() !== null}
      label={fixing() ? issuesLabel(impact.lost().length) : title()}
      title={fixing() ? issuesLabel(impact.lost().length) : title()}
      contentKey={id() ?? undefined}
      onClose={props.panel.close}
      onBack={fixing() ? fixed : props.panel.canGoBack() ? props.panel.back : undefined}
      backLabel={fixing() ? title() : undefined}
      footer={
        <Show
          when={!fixing()}
          fallback={
            <button
              type="button"
              class="btn btn--primary btn--sm"
              disabled={impact.lost().some((use) => impact.value(use) === '')}
              onClick={fixed}
            >
              Done
            </button>
          }
        >
          <span class="choose-models__change" role="status">
            <ImpactWarning impact={impact} />
          </span>
          <button type="button" class="btn btn--outline btn--sm" onClick={props.panel.close}>
            Keep it
          </button>
          <Show
            when={impact.issues() === 0}
            fallback={
              <button
                type="button"
                class="btn btn--primary btn--sm"
                onClick={() => setFixing(true)}
              >
                {issuesLabel(impact.issues())}
              </button>
            }
          >
            <button
              type="button"
              class="btn btn--danger btn--sm"
              disabled={busy() || uses.loading}
              onClick={() => void remove()}
            >
              Remove
            </button>
          </Show>
        </Show>
      }
    >
      <Show
        when={fixing()}
        fallback={
          <div class="remove-connection">
            <p>
              Its key is erased from Manifest. Its requests and their costs stay in your history,
              and a new connection can take its name.
            </p>
            <Show when={impact.lost().length > 0}>
              <p>Keys still route to it. Choose what replaces it before you remove it.</p>
            </Show>
          </div>
        }
      >
        <FixIssues impact={impact} />
      </Show>
    </SidePanel>
  );
};

export default RemoveConnectionPanel;
