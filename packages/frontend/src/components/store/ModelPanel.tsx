import { Show, type Component } from 'solid-js';
import { findOffer, modelHref, readModelView } from '../../services/model-product.js';
import type { Panel } from '../../services/panel.js';
import type { StoreData } from '../../services/store-data.js';
import SidePanel from '../ui/SidePanel.jsx';
import StoreItemProduct from './StoreItemProduct.jsx';

/** A model of the list, in the right panel. */
const ModelPanel: Component<{ store: StoreData; panel: Panel }> = (props) => {
  const view = () => {
    const shown = props.panel.view();
    return shown?.kind === 'model' ? readModelView(shown.id) : null;
  };
  const id = () => view()?.id ?? null;
  const item = () => {
    const wanted = id();
    return wanted === null ? undefined : props.store.find(wanted);
  };

  return (
    <SidePanel
      class="side-panel--wide"
      open={id() !== null}
      label={item()?.name ?? 'Model'}
      title="Model"
      contentKey={props.panel.view()?.id}
      pageHref={item() && modelHref(item()!.id, findOffer(item()!, view()?.offer))}
      onClose={props.panel.close}
      onBack={props.panel.canGoBack() ? props.panel.back : undefined}
    >
      <Show
        when={item()}
        fallback={
          <Show when={props.store.models.latest}>
            <p class="model-product__none">Manifest has no model with this name.</p>
          </Show>
        }
      >
        {(found) => (
          <Show keyed when={props.panel.view()?.id}>
            <StoreItemProduct
              item={found()}
              variant={view()?.offer}
              store={props.store}
              panel={props.panel}
            />
          </Show>
        )}
      </Show>
    </SidePanel>
  );
};

export default ModelPanel;
