import { A } from '@solidjs/router';
import { For, Show, type Component } from 'solid-js';
import { keyUsesModel, type ModelKey } from 'manifest-shared';
import { formatNumber } from '../../services/formatters.js';
import { keyIcon } from '../../services/key-icon.js';
import { routeUseText } from '../../services/model-product.js';

/** The keys that depend on a model, and in what way. */
const UsedBy: Component<{ keys: ModelKey[]; onReplace?: () => void }> = (props) => {
  const using = () => props.keys.filter(keyUsesModel);
  const others = () => props.keys.filter((key) => key.can_use && !keyUsesModel(key)).length;

  return (
    <div class="used-by">
      <Show
        when={using().length > 0}
        fallback={<p class="model-product__none">No key routes to this model or calls it.</p>}
      >
        <ul class="used-by__list">
          <For each={using()}>
            {(key) => (
              <li class="used-by__key">
                <img src={keyIcon(key.platform, null)} alt="" width="20" height="20" />
                <span class="used-by__text">
                  <A href={`/keys/${encodeURIComponent(key.name)}/routing`}>{key.display_name}</A>
                  <For each={key.routes}>{(use) => <span>{routeUseText(use)}</span>}</For>
                  <For each={key.redirects}>
                    {(from) => (
                      <span title="An earlier replacement sends these requests to this model">
                        Requests for {from} come here
                      </span>
                    )}
                  </For>
                  <Show when={key.named}>
                    {(named) => (
                      <span title="Its own code asks for this model by name">
                        Called by name, {formatNumber(named().requests)}{' '}
                        {named().requests === 1 ? 'request' : 'requests'} in 30 days
                      </span>
                    )}
                  </Show>
                </span>
              </li>
            )}
          </For>
        </ul>
        <Show when={props.onReplace}>
          <button
            type="button"
            class="btn btn--outline btn--sm used-by__replace"
            onClick={() => props.onReplace!()}
          >
            Replace in {using().length === 1 ? 'this key' : `these ${using().length} keys`}…
          </button>
        </Show>
      </Show>
      <Show when={others() > 0}>
        <p class="model-product__none">
          {others()} {using().length > 0 ? 'other ' : ''}
          {others() === 1 ? 'key' : 'keys'} can use it.
        </p>
      </Show>
    </div>
  );
};

export default UsedBy;
