import type { Component } from 'solid-js';
import type { StoreItem, StoreItemKind } from 'manifest-shared';
import type { Panel } from '../../services/panel.js';
import type { StoreData } from '../../services/store-data.js';
import { modelKind } from './ModelProduct.jsx';
import StoreProduct, { type StoreKindDefinition } from './StoreProduct.jsx';

/** How each kind of the store shows its items. A new kind must add its own here. */
export const STORE_PRODUCTS: {
  [K in StoreItemKind]: StoreKindDefinition<Extract<StoreItem, { kind: K }>>;
} = {
  model: modelKind,
};

/**
 * The definition of an item's own kind. TypeScript cannot tie a lookup by
 * `item.kind` to the item's type once there are several kinds, so it is widened
 * here, the one place that pairs them.
 */
export const productOf = (item: StoreItem): StoreKindDefinition<StoreItem> =>
  STORE_PRODUCTS[item.kind] as unknown as StoreKindDefinition<StoreItem>;

/** The page of one item of the store, through its kind. */
const StoreItemProduct: Component<{
  item: StoreItem;
  /** Which of its offers the page is about, when it is about one. */
  variant?: string;
  store: StoreData;
  panel: Panel;
}> = (props) => (
  <StoreProduct
    item={props.item}
    definition={productOf(props.item)}
    variant={props.variant}
    store={props.store}
    panel={props.panel}
  />
);

export default StoreItemProduct;
