import type { Component } from 'solid-js';

interface RoutingNoDefaultModelProps {
  onAdd: () => void;
}

/**
 * Body of the Default card of a key that has no default model. Such a key is
 * not broken: requests that name a model still route, and only `auto` is
 * answered with the M101 message. The card says so, or it reads as a page that failed to load.
 */
const RoutingNoDefaultModel: Component<RoutingNoDefaultModelProps> = (props) => (
  <div class="routing-card__empty">
    <span class="routing-card__empty-title">No default model</span>
    <p class="routing-card__empty-desc">
      Requests that name a model still work. <code class="routing-card__empty-code">auto</code>{' '}
      requests get an error message.
    </p>
    <button type="button" class="btn btn--primary btn--sm" onClick={() => props.onAdd()}>
      Add model
    </button>
  </div>
);

export default RoutingNoDefaultModel;
