import type { Component } from 'solid-js';

/**
 * A value with the name of what it is, as a small tag: "Connection name: Default".
 * For a value that says nothing alone, next to a title or in the breadcrumb.
 */
const NameTag: Component<{ name: string; value: string }> = (props) => (
  <span class="name-tag">
    <span class="name-tag__name">{props.name}:</span>
    <span class="name-tag__value">{props.value}</span>
  </span>
);

export default NameTag;
