import { For, type Component } from 'solid-js';
import SkeletonText from './SkeletonText.jsx';

const TILES = 9;

/** Stands in for the supported providers of a provider page while they load. */
const SupportedProvidersSkeleton: Component = () => (
  <div
    role="status"
    aria-label="Loading supported providers"
    style="display: grid; grid-template-columns: repeat(auto-fill, minmax(280px, 1fr)); gap: 16px;"
  >
    <For each={Array.from({ length: TILES })}>
      {() => (
        <div
          class="panel"
          style="padding: 16px; display: flex; flex-direction: column; gap: 12px; margin-bottom: 0;"
        >
          <div style="display: flex; align-items: center; gap: 10px; height: 24px;">
            <span class="skeleton" style="width: 24px; height: 24px; border-radius: 4px;" />
            <SkeletonText width="110px" />
          </div>
          <div style="display: flex; align-items: center; justify-content: flex-end; height: 32px;">
            <SkeletonText width="72px" />
          </div>
        </div>
      )}
    </For>
  </div>
);

export default SupportedProvidersSkeleton;
