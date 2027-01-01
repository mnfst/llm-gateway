import { Title } from '@solidjs/meta';
import { A, useParams, useSearchParams } from '@solidjs/router';
import { Show, type Component } from 'solid-js';
import ErrorState from '../components/ErrorState.jsx';
import ChooseModelsPanel from '../components/store/ChooseModelsPanel.jsx';
import ReplaceModelPanel from '../components/store/ReplaceModelPanel.jsx';
import RouteModelPanel from '../components/store/RouteModelPanel.jsx';
import ShareModelsPanel from '../components/store/ShareModelsPanel.jsx';
import ConnectPanel from '../components/store/ConnectPanel.jsx';
import StoreItemProduct from '../components/store/StoreItemProduct.jsx';
import { OFFER_PARAM } from '../services/model-product.js';
import { usePanel } from '../services/panel.js';
import { createStoreData } from '../services/store-data.js';
import '../styles/store.css';

/** One model on a page of its own: what its panel shows, at an address to share. */
const ModelPage: Component = () => {
  const params = useParams<{ maker: string; slug: string }>();
  const [search] = useSearchParams();
  const store = createStoreData();
  const panel = usePanel();
  const from = () => {
    const value = search[OFFER_PARAM];
    return typeof value === 'string' ? value : undefined;
  };
  const item = () =>
    store.find(`${decodeURIComponent(params.maker)}/${decodeURIComponent(params.slug)}`);

  return (
    <div class="container--sm model-page">
      <Title>{item()?.name ?? 'Model'} | Manifest</Title>
      <A class="btn btn--ghost btn--sm account-back-btn" href="/models">
        <svg
          xmlns="http://www.w3.org/2000/svg"
          width="16"
          height="16"
          fill="currentColor"
          viewBox="0 0 24 24"
          aria-hidden="true"
        >
          <path d="M14.71 7.29a.996.996 0 0 0-1.41 0l-4 4a.996.996 0 0 0 0 1.41l4 4c.2.2.45.29.71.29s.51-.1.71-.29a.996.996 0 0 0 0-1.41L11.43 12l3.29-3.29a.996.996 0 0 0 0-1.41Z" />
        </svg>
        Back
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
                <A class="btn btn--outline btn--sm" href="/models/catalog">
                  See all models
                </A>
              </div>
            </Show>
          }
        >
          {(found) => (
            <Show keyed when={`${found().id} ${from() ?? ''}`}>
              <StoreItemProduct item={found()} variant={from()} store={store} panel={panel} />
            </Show>
          )}
        </Show>
      </Show>
      <ConnectPanel panel={panel} store={store} />
      <ChooseModelsPanel panel={panel} store={store} />
      <ShareModelsPanel panel={panel} store={store} />
      <ReplaceModelPanel panel={panel} onReplaced={store.reload} />
      <RouteModelPanel panel={panel} store={store} />
    </div>
  );
};

export default ModelPage;
