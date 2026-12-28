import { createSignal, Match, Switch, type Component } from 'solid-js';
import type { ModelOfferRow } from 'manifest-shared';
import { offerState } from '../../services/model-product.js';

/** Get when nothing serves it yet, a switch once a connection can. */
const OfferAction: Component<{
  row: ModelOfferRow;
  onGet: () => void;
  onSwitch: (on: boolean) => Promise<unknown>;
}> = (props) => {
  const [busy, setBusy] = createSignal(false);
  const state = () => offerState(props.row.offer);
  const name = () => `${props.row.item.name} with ${props.row.offer.provider_name}`;
  const flip = async () => {
    setBusy(true);
    try {
      await props.onSwitch(state() !== 'active');
    } catch {
      // The request already said why.
    } finally {
      setBusy(false);
    }
  };
  return (
    <Switch>
      <Match when={state() === 'available'}>
        <button
          type="button"
          class="btn btn--outline btn--sm model-table__get"
          aria-label={`Get ${name()}`}
          onClick={props.onGet}
        >
          Get
        </button>
      </Match>
      <Match when={true}>
        <button
          type="button"
          role="switch"
          aria-checked={state() === 'active'}
          aria-label={`Use ${name()}`}
          class="settings-switch"
          classList={{ 'settings-switch--on': state() === 'active' }}
          disabled={busy()}
          onClick={() => void flip()}
        >
          <span class="settings-switch__track">
            <span class="settings-switch__thumb" />
          </span>
        </button>
      </Match>
    </Switch>
  );
};

export default OfferAction;
