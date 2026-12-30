import { A } from '@solidjs/router';
import { Title } from '@solidjs/meta';
import { Show, type Component } from 'solid-js';

/**
 * The 404 page. `plainLink` renders the way back as a plain `<a>` (a full page
 * load): for the malformed-URL fallback, where the router's `<A>` would throw
 * again on the same path. `landmark` makes it the page's main landmark, for
 * when it renders outside the app shell's `<main>`.
 */
const NotFound: Component<{ plainLink?: boolean; landmark?: boolean }> = (props) => {
  const arrow = () => (
    <svg
      width="16"
      height="16"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      stroke-width="2"
      stroke-linecap="round"
      stroke-linejoin="round"
      aria-hidden="true"
    >
      <path d="m15 18-6-6 6-6" />
    </svg>
  );
  return (
    <>
      <Title>Page Not Found - Manifest</Title>
      <div class="not-found" role={props.landmark ? 'main' : undefined}>
        <span class="not-found__code">404</span>
        <h1 class="not-found__title">Page not found</h1>
        <p class="not-found__text">The page you're looking for doesn't exist or has been moved.</p>
        <Show
          when={props.plainLink}
          fallback={
            <A href="/" class="not-found__link">
              {arrow()}
              Back to dashboard
            </A>
          }
        >
          <a href="/" class="not-found__link">
            {arrow()}
            Back to dashboard
          </a>
        </Show>
      </div>
    </>
  );
};

export default NotFound;
