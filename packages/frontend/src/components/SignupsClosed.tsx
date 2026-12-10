import { A } from '@solidjs/router';
import type { Component } from 'solid-js';

/** Shown on /register when the instance's operator closed sign-ups. */
const SignupsClosed: Component<{ loginHref: string }> = (props) => (
  <>
    <div class="auth-header">
      <h1 class="auth-header__title">Sign-ups are closed</h1>
      <p class="auth-header__subtitle">
        This Manifest instance doesn't accept new accounts. Ask its administrator for access.
      </p>
    </div>
    <div class="auth-footer">
      <span>Already have an account? </span>
      <A href={props.loginHref} class="auth-footer__link">
        Sign in
      </A>
    </div>
  </>
);

export default SignupsClosed;
