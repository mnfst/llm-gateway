import type { Component } from 'solid-js';

interface LabelFilterProblemProps {
  /** The validator's or the API's sentence. */
  message: string;
  /** Removes every label filter from the URL. */
  onClear: () => void;
}

/** Shown instead of a page's data when its label filter cannot be applied (LEAD-D15). */
const LabelFilterProblem: Component<LabelFilterProblemProps> = (props) => (
  <div class="empty-state label-filter-problem" role="alert">
    <div class="empty-state__title">This filter cannot be applied</div>
    <p class="label-filter-problem__message">{props.message}</p>
    <button type="button" class="btn btn--outline btn--sm" onClick={() => props.onClear()}>
      Clear label filters
    </button>
  </div>
);

export default LabelFilterProblem;
