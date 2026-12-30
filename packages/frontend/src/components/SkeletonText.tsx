import type { Component } from 'solid-js';

/** Inline placeholder for a piece of text. It sits on a normal line of text, so
 *  the line keeps the height it will have once the text is there. */
const SkeletonText: Component<{ width: string }> = (props) => (
  <span
    class="skeleton"
    style={{
      display: 'inline-block',
      width: props.width,
      height: '0.8em',
      'vertical-align': 'middle',
    }}
  />
);

export default SkeletonText;
