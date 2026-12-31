import { A } from '@solidjs/router';
import { Title } from '@solidjs/meta';
import { Show, createResource, type Component } from 'solid-js';
import { SELF_HOSTING_GUIDE_URL } from '../services/self-hosting-guide.js';
import { checkIsSelfHosted } from '../services/setup-status.js';

/**
 * Shown on /register when sign-ups are closed. A self-hosted instance sends
 * the visitor to its administrator; Manifest Cloud has none to ask, so it
 * sends them to the self-hosting guide.
 */
const SignupsClosed: Component<{ loginHref: string }> = (props) => {
  const [selfHosted] = createResource(checkIsSelfHosted);
  return (
    <>
      <Title>Sign-ups closed - Manifest</Title>
      <Show when={selfHosted() !== undefined}>
        <div class="auth-header">
          <h1 class="auth-header__title">Sign-ups are closed</h1>
          <p class="auth-header__subtitle">
            {selfHosted()
              ? "This Manifest instance doesn't accept new accounts. Ask its administrator for access."
              : "Manifest Cloud doesn't accept new accounts. Manifest is open source: run it on your own server, with every provider and no request limit."}
          </p>
        </div>
        <Show when={!selfHosted()}>
          <a
            class="auth-form__submit auth-form__submit--link"
            href={SELF_HOSTING_GUIDE_URL}
            target="_blank"
            rel="noopener noreferrer"
          >
            Self-host Manifest
          </a>
        </Show>
        <div class="auth-footer">
          <span>Already have an account? </span>
          <A href={props.loginHref} class="auth-footer__link">
            Sign in
          </A>
        </div>
      </Show>
    </>
  );
};

export default SignupsClosed;
