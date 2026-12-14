import { Show, createMemo, type Component } from 'solid-js';
import '../styles/model-deprecation.css';
import {
  deprecationSentence,
  deprecationTagLabel,
  deprecationTone,
} from '../services/model-deprecation-copy.js';
import { getDeprecation } from '../services/model-deprecations-store.js';

interface ModelDeprecationTagProps {
  /** Provider id as the route stores it. */
  provider: string | null | undefined;
  /** Model id as the route stores it. */
  model: string | null | undefined;
  /**
   * Set false where a link cannot go, such as inside a button. The tag then
   * keeps its tooltip but does not link to the public page.
   */
  link?: boolean;
}

/**
 * A small tag shown next to a model name when its provider has deprecated the
 * model or scheduled its shutdown. Renders nothing for any other model.
 */
const ModelDeprecationTag: Component<ModelDeprecationTagProps> = (props) => {
  const deprecation = createMemo(() => getDeprecation(props.provider, props.model));

  return (
    <Show when={deprecation()}>
      {(found) => {
        const label = () => deprecationTagLabel(found());
        const sentence = () => deprecationSentence(found());
        const classes = () =>
          `model-deprecation-tag model-deprecation-tag--${deprecationTone(found())}`;
        const linkUrl = () => (props.link === false ? null : found().url);
        return (
          <Show
            when={linkUrl()}
            fallback={
              <span class={classes()} title={sentence()}>
                {label()}
                <span class="sr-only">. {sentence()}</span>
              </span>
            }
          >
            {(url) => (
              <a
                class={classes()}
                href={url()}
                target="_blank"
                rel="noopener"
                title={sentence()}
                aria-label={`${label()}. ${sentence()} Opens in a new tab.`}
                draggable={false}
                onClick={(event) => event.stopPropagation()}
              >
                {label()}
              </a>
            )}
          </Show>
        );
      }}
    </Show>
  );
};

export default ModelDeprecationTag;
