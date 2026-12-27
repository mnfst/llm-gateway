import type { Component } from 'solid-js';
import '../styles/tag-filter.css';

interface TagFilterProblemProps {
  /** The validator's or the API's sentence. */
  message: string;
  /** Removes every tag filter from the URL. */
  onClear: () => void;
}

/** Shown instead of a page's data when its tag filter cannot be applied (LEAD-D15). */
const TagFilterProblem: Component<TagFilterProblemProps> = (props) => (
  <div class="empty-state tag-filter-problem" role="alert">
    <div class="empty-state__title">This filter cannot be applied</div>
    <p class="tag-filter-problem__message">{props.message}</p>
    <button type="button" class="btn btn--outline btn--sm" onClick={() => props.onClear()}>
      Clear tag filters
    </button>
  </div>
);

export default TagFilterProblem;
