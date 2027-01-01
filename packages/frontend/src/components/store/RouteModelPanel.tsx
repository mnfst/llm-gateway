import {
  createEffect,
  createResource,
  createSignal,
  For,
  on,
  Show,
  type Component,
} from 'solid-js';
import { A } from '@solidjs/router';
import { isOfferActive, type ModelKey, type StoreOffer } from 'manifest-shared';
import { getModelKeys } from '../../services/api/store.js';
import { createSafeResource } from '../../services/safe-resource.js';
import { keyIcon } from '../../services/key-icon.js';
import type { Panel } from '../../services/panel.js';
import {
  addToKey,
  defaultTier,
  FALLBACKS_PER_TIER,
  mainRoute,
  offerRoute,
  type RouteRole,
} from '../../services/route-model.js';
import type { StoreData } from '../../services/store-data.js';
import { PAYMENT_LABELS } from '../../services/store-view.js';
import { toast } from '../../services/toast-store.js';
import SidePanel from '../ui/SidePanel.jsx';

/**
 * Puts an active model in the routing of a key: `?panel=route:<store id>`.
 * The person picks the key, the provider when several serve the model, and
 * whether it is the main model or a fallback.
 */
const RouteModelPanel: Component<{ store: StoreData; panel: Panel }> = (props) => {
  const id = () => (props.panel.view()?.kind === 'route' ? props.panel.view()!.id : null);
  const item = () => {
    const current = id();
    return current ? props.store.find(current) : undefined;
  };
  const name = () => item()?.name ?? id() ?? '';
  const offers = (): StoreOffer[] => item()?.offers.filter(isOfferActive) ?? [];

  const [keys] = createSafeResource(id, getModelKeys);
  const usable = () => (keys.latest ?? []).filter((key) => key.can_use);
  const limited = () => (keys.latest ?? []).filter((key) => !key.can_use);
  const [key, setKey] = createSignal<string | null>(null);
  const [through, setThrough] = createSignal(0);
  const [role, setRole] = createSignal<RouteRole | null>(null);
  const [busy, setBusy] = createSignal(false);

  createEffect(
    on(id, () => {
      setKey(null);
      setThrough(0);
      setRole(null);
    }),
  );
  // One key to choose from: it is the choice.
  createEffect(() => {
    const [only, ...others] = usable();
    if (only && others.length === 0 && key() === null) setKey(only.name);
  });

  const [tier] = createResource(key, (agent) => defaultTier(agent).catch(() => undefined));
  const fallbacks = () => tier()?.fallback_routes?.length ?? 0;
  const main = () => mainRoute(tier());
  /** The name the store gives the main model now, else its own id. */
  const mainName = () => {
    const route = main();
    if (!route) return null;
    const found = props.store
      .all()
      .find((model) =>
        model.offers.some(
          (offer) => offer.provider === route.provider && offer.model === route.model,
        ),
      );
    return found?.name ?? route.model;
  };
  const keyName = () => usable().find((candidate) => candidate.name === key())?.display_name ?? '';

  const close = () => (props.panel.canGoBack() ? props.panel.back() : props.panel.close());
  const save = async () => {
    // Save is off until a key and a role are picked, and offers() holds one.
    const agent = key()!;
    const offer = offers()[through()]!;
    const chosen = role()!;
    setBusy(true);
    try {
      const undo = await addToKey(agent, offerRoute(offer), chosen);
      toast.success(
        chosen === 'main'
          ? `${name()} is the main model of ${keyName()}`
          : `${name()} is a fallback of ${keyName()}`,
        undefined,
        { label: 'Undo', run: () => void undo().then(props.store.reload, () => undefined) },
      );
      props.store.reload();
      close();
    } catch {
      // The request already said why. The choice stays.
    } finally {
      setBusy(false);
    }
  };

  const KeyRow: Component<{ key: ModelKey; disabled?: boolean }> = (row) => (
    <label
      class="route-model__key"
      classList={{ 'route-model__option--off': row.disabled }}
      title={row.disabled ? 'Limited to other models' : undefined}
    >
      <input
        type="radio"
        class="sr-only"
        name="route-model-key"
        checked={key() === row.key.name}
        disabled={row.disabled}
        onChange={() => {
          setKey(row.key.name);
          setRole(null);
        }}
      />
      <img src={keyIcon(row.key.platform, null)} alt="" width="20" height="20" />
      <span class="route-model__key-name">{row.key.display_name}</span>
      <Show when={row.disabled}>
        <span class="route-model__hint">Limited</span>
      </Show>
    </label>
  );

  return (
    <SidePanel
      open={id() !== null}
      label={`Use ${name()}`}
      title={`Use ${name()}`}
      contentKey={id() ?? undefined}
      onClose={props.panel.close}
      onBack={props.panel.canGoBack() ? () => props.panel.back() : undefined}
      footer={
        <>
          <button type="button" class="btn btn--outline btn--sm" onClick={close}>
            Cancel
          </button>
          <button
            type="button"
            class="btn btn--primary btn--sm"
            disabled={busy() || !key() || !role() || offers().length === 0}
            onClick={() => void save()}
          >
            Save
          </button>
        </>
      }
    >
      <Show when={keys.error}>
        <p role="alert">Your keys could not be loaded.</p>
      </Show>
      <Show when={keys.latest} fallback={<span class="skeleton skeleton--text" />}>
        <Show
          when={usable().length > 0}
          fallback={
            <p class="model-product__none">
              No key can use {name()} yet: each one is limited to other models.
            </p>
          }
        >
          <fieldset class="route-model__group">
            <legend>Choose a key</legend>
            <div class="route-model__keys">
              <For each={usable()}>{(candidate) => <KeyRow key={candidate} />}</For>
              <For each={limited()}>{(candidate) => <KeyRow key={candidate} disabled />}</For>
            </div>
          </fieldset>

          <Show when={offers().length > 1}>
            <fieldset class="route-model__group">
              <legend>Through</legend>
              <For each={offers()}>
                {(offer, index) => (
                  <label class="route-model__option">
                    <input
                      type="radio"
                      name="route-model-offer"
                      checked={through() === index()}
                      onChange={() => setThrough(index())}
                    />
                    <span class="route-model__text">{offer.provider_name}</span>
                    <span class="route-model__hint">{PAYMENT_LABELS[offer.auth_type]}</span>
                  </label>
                )}
              </For>
            </fieldset>
          </Show>

          <Show when={key()}>
            <fieldset class="route-model__group" aria-busy={tier.loading}>
              <legend>Quick setup</legend>
              <p class="route-model__hint">
                Where {name()} goes in the default routing of this key.
              </p>
              <label class="route-model__option route-model__option--stacked">
                <input
                  type="radio"
                  name="route-model-role"
                  checked={role() === 'main'}
                  onChange={() => setRole('main')}
                />
                <span class="route-model__text">
                  Main model
                  <span class="route-model__hint">
                    {mainName() ? `Takes the place of ${mainName()}` : 'Takes every request'}
                  </span>
                </span>
              </label>
              <label
                class="route-model__option route-model__option--stacked"
                classList={{ 'route-model__option--off': fallbacks() >= FALLBACKS_PER_TIER }}
              >
                <input
                  type="radio"
                  name="route-model-role"
                  checked={role() === 'fallback'}
                  disabled={fallbacks() >= FALLBACKS_PER_TIER}
                  onChange={() => setRole('fallback')}
                />
                <span class="route-model__text">
                  Fallback
                  <span class="route-model__hint">
                    {fallbacks() >= FALLBACKS_PER_TIER
                      ? `This key has ${FALLBACKS_PER_TIER} fallbacks already`
                      : 'Tried when the models before it fail'}
                  </span>
                </span>
              </label>
            </fieldset>
            {/* The quick setup only knows two places: the routing page of the key has them all. */}
            <div class="route-model__more">
              <span>Need another place, such as a custom tier?</span>
              <A
                class="btn btn--outline btn--sm"
                href={`/keys/${encodeURIComponent(key()!)}/routing`}
              >
                Set up the routing of {keyName()}
              </A>
            </div>
          </Show>
        </Show>
      </Show>
    </SidePanel>
  );
};

export default RouteModelPanel;
