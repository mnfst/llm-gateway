import { Title } from '@solidjs/meta';
import { A, useParams } from '@solidjs/router';
import { Show, type Component } from 'solid-js';
import ErrorState from '../components/ErrorState.jsx';
import ChooseModelsPanel from '../components/store/ChooseModelsPanel.jsx';
import ReplaceModelPanel from '../components/store/ReplaceModelPanel.jsx';
import ShareModelsPanel from '../components/store/ShareModelsPanel.jsx';
import ConnectPanel from '../components/store/ConnectPanel.jsx';
import StoreItemProduct from '../components/store/StoreItemProduct.jsx';
import { usePanel } from '../services/panel.js';
import { createStoreData } from '../services/store-data.js';
import '../styles/store.css';

/** One model on a page of its own: what its panel shows, at an address to share. */
const ModelPage: Component = () => {
  const params = useParams<{ maker: string; slug: string }>();
  const store = createStoreData();
  const panel = usePanel();
  const item = () =>
    store.find(`${decodeURIComponent(params.maker)}/${decodeURIComponent(params.slug)}`);

  return (
    <div class="container--sm model-page">
      <Title>{item()?.name ?? 'Model'} | Manifest</Title>
      <A class="model-page__back" href="/models">
        ← Models
      </A>
      <Show
        when={!store.models.error}
        fallback={
          <ErrorState
            title="The model could not be loaded"
            error={store.models.error}
            onRetry={store.retry}
          />
        }
      >
        <Show
          when={item()}
          fallback={
            <Show when={store.models.latest} fallback={<span class="skeleton skeleton--text" />}>
              <div class="empty-state">
                <div class="empty-state__title">Manifest has no model with this name</div>
                <p>It may have been renamed. Search for it in the list.</p>
                <A class="btn btn--outline btn--sm" href="/models?tab=all">
                  See all models
                </A>
              </div>
            </Show>
          }
        >
          {(found) => (
            <Show keyed when={found().id}>
              <StoreItemProduct item={found()} store={store} panel={panel} />
            </Show>
          )}
        </Show>
      </Show>
      <ConnectPanel panel={panel} store={store} />
      <ChooseModelsPanel panel={panel} store={store} />
      <ShareModelsPanel panel={panel} store={store} />
      <ReplaceModelPanel panel={panel} onReplaced={store.reload} />
    </div>
  );
};

export default ModelPage;
