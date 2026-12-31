import { A, useLocation, useSearchParams } from '@solidjs/router';
import { Title, Meta } from '@solidjs/meta';
import {
  type Component,
  createSignal,
  createUniqueId,
  lazy,
  onCleanup,
  onMount,
  Show,
} from 'solid-js';
import SocialButtons from '../components/SocialButtons.jsx';
import { authClient } from '../services/auth-client.js';
import { appendSearch, getAuthDestination } from '../services/auth-redirects.js';
import { getLastAuthMethod, setLastAuthMethod } from '../services/last-auth-method.js';
import { SELF_HOSTING_GUIDE_URL } from '../services/self-hosting-guide.js';
import {
  checkIsSelfHosted,
  checkSignupsEnabled,
  checkSocialProviders,
} from '../services/setup-status.js';

const RESEND_COOLDOWN_SECONDS = 60;

// The "Sign in as dev" button and the seed credentials it holds live in their
// own module, imported only when `import.meta.env.DEV`: a production build
// replaces the condition with false, drops the import, and emits no chunk.
const DevSignIn = import.meta.env.DEV ? lazy(() => import('../components/DevSignIn.jsx')) : null;

const Login: Component = () => {
  const [email, setEmail] = createSignal('');
  const [password, setPassword] = createSignal('');
  const [error, setError] = createSignal('');
  const [loading, setLoading] = createSignal(false);
  const [needsVerification, setNeedsVerification] = createSignal(false);
  const [resendCooldown, setResendCooldown] = createSignal(0);
  const [socialProviders, setSocialProviders] = createSignal<string[]>([]);
  const [signupsEnabled, setSignupsEnabled] = createSignal(true);
  const [selfHosted, setSelfHosted] = createSignal(true);
  const [lastAuthMethod] = createSignal(getLastAuthMethod());
  const [searchParams] = useSearchParams();
  const location = useLocation();
  const emailId = createUniqueId();
  const passwordId = createUniqueId();
  const errorId = createUniqueId();

  onMount(async () => {
    if (searchParams.error === 'account_not_linked') {
      setNeedsVerification(true);
      setError(
        'This email already has an account. Enter it below to get a verification link. To sign in with Discord, confirm your email address on Discord first.',
      );
    } else if (searchParams.error === 'SIGNUPS_DISABLED') {
      setError(
        (await checkIsSelfHosted())
          ? 'Sign-ups are closed on this Manifest instance. Sign in with an existing account or ask its administrator for access.'
          : "Manifest Cloud doesn't accept new accounts. Sign in with an existing account, or run Manifest on your own server.",
      );
    } else if (searchParams.error || searchParams.oauth === 'failed') {
      setError('Login failed. Please try again or use a different method.');
    }
    setSocialProviders(await checkSocialProviders());
    setSignupsEnabled(await checkSignupsEnabled());
    setSelfHosted(await checkIsSelfHosted());
  });

  let cooldownInterval: ReturnType<typeof setInterval> | undefined;

  const startCooldown = () => {
    setResendCooldown(RESEND_COOLDOWN_SECONDS);
    if (cooldownInterval) clearInterval(cooldownInterval);
    cooldownInterval = setInterval(() => {
      setResendCooldown((prev) => {
        if (prev <= 1) {
          clearInterval(cooldownInterval);
          cooldownInterval = undefined;
          return 0;
        }
        return prev - 1;
      });
    }, 1000);
  };

  onCleanup(() => {
    if (cooldownInterval) clearInterval(cooldownInterval);
  });

  const handleSubmit = async (e: Event) => {
    e.preventDefault();
    setError('');
    setNeedsVerification(false);
    setLoading(true);

    const { error: authError } = await authClient.signIn.email({
      email: email(),
      password: password(),
    });

    setLoading(false);

    if (authError) {
      const msg = authError.message ?? '';
      if (
        msg.toLowerCase().includes('email is not verified') ||
        authError.code === 'EMAIL_NOT_VERIFIED'
      ) {
        setNeedsVerification(true);
        setError('Please verify your email before signing in.');
        return;
      }
      setError(msg || 'Invalid email or password');
      return;
    }

    setLastAuthMethod('email');
    window.location.href = getAuthDestination(searchParams, location.search);
  };

  const handleResendVerification = async () => {
    if (resendCooldown() > 0) return;
    if (!email().trim()) {
      setError('Enter your email address to receive a verification link.');
      return;
    }

    const { error: resendError } = await authClient.sendVerificationEmail({
      email: email(),
      callbackURL: getAuthDestination(searchParams, location.search),
    });

    if (resendError) {
      setError(resendError.message ?? 'Failed to resend verification email');
      return;
    }

    startCooldown();
    setError('Verification email sent! Check your inbox.');
  };

  return (
    <>
      <Title>Sign In - Manifest</Title>
      <Meta name="description" content="Sign in to Manifest to monitor your AI agents." />
      <div class="auth-header">
        <h1 class="auth-header__title">Welcome back</h1>
        <p class="auth-header__subtitle">Take control of your AI costs</p>
      </div>

      <SocialButtons enabledProviders={socialProviders()} lastUsed={lastAuthMethod()} />

      <Show when={socialProviders().length > 0}>
        <div class="auth-divider">
          <span class="auth-divider__text">or</span>
        </div>
      </Show>

      <form class="auth-form" onSubmit={handleSubmit}>
        {DevSignIn && (
          <DevSignIn
            disabled={loading()}
            destination={getAuthDestination(searchParams, location.search)}
            onStart={() => {
              setError('');
              setLoading(true);
            }}
            onError={(message) => {
              setLoading(false);
              setError(message);
            }}
          />
        )}
        {error() && (
          <div id={errorId} class="auth-form__error" role="alert">
            {error()}
          </div>
        )}
        <label class="auth-form__label" for={emailId}>
          Email
          <input
            ref={(el) => requestAnimationFrame(() => el.focus())}
            id={emailId}
            class="auth-form__input"
            type="email"
            autocomplete="email"
            placeholder="you@example.com"
            value={email()}
            onInput={(e) => setEmail(e.currentTarget.value)}
            required
            aria-describedby={error() ? errorId : undefined}
          />
        </label>
        <Show when={needsVerification()}>
          <button
            type="button"
            class="auth-form__link-btn"
            onClick={handleResendVerification}
            disabled={resendCooldown() > 0}
          >
            {resendCooldown() > 0 ? `Resend in ${resendCooldown()}s` : 'Send verification email'}
          </button>
        </Show>
        <label class="auth-form__label" for={passwordId}>
          Password
          <input
            id={passwordId}
            class="auth-form__input"
            type="password"
            autocomplete="current-password"
            placeholder="Enter your password"
            value={password()}
            onInput={(e) => setPassword(e.currentTarget.value)}
            required
            aria-describedby={error() ? errorId : undefined}
          />
        </label>
        <div class="auth-form__actions">
          <A href="/reset-password" class="auth-form__forgot">
            Forgot password?
          </A>
        </div>
        <button class="auth-form__submit" type="submit" disabled={loading()}>
          {loading() ? <span class="spinner" /> : 'Sign in'}
        </button>
      </form>
      <Show when={signupsEnabled()}>
        <div class="auth-footer">
          <span>Don't have an account? </span>
          <A href={appendSearch('/register', location.search)} class="auth-footer__link">
            Sign up
          </A>
        </div>
      </Show>
      <Show when={!signupsEnabled() && !selfHosted()}>
        <div class="auth-footer">
          <span>No account? </span>
          <a
            href={SELF_HOSTING_GUIDE_URL}
            class="auth-footer__link"
            target="_blank"
            rel="noopener noreferrer"
          >
            Run Manifest on your own server
          </a>
        </div>
      </Show>
    </>
  );
};

export default Login;
