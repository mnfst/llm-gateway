import { type Component } from 'solid-js';
import { authClient } from '../services/auth-client.js';
import { setLastAuthMethod } from '../services/last-auth-method.js';

// Dev-only seed credentials (see packages/backend/src/database/database-seeder.service.ts,
// seeded only when SEED_DATA=true / non-production). This module is loaded only
// behind `import.meta.env.DEV` (Login.tsx), so production builds never emit it:
// the literals cannot ship. The account exists only in a dev database.
const DEV_EMAIL = 'admin@manifest.build';
const DEV_PASSWORD = 'manifest';

interface DevSignInProps {
  disabled: boolean;
  /**
   * Where the page goes once signed in: the same destination as the email form
   * (a `redirect` target or a pending signed OAuth/MCP authorization).
   */
  destination: string;
  /** The sign-in started: the page clears its error and shows it is busy. */
  onStart: () => void;
  /** The sign-in failed, with the sentence to show. */
  onError: (message: string) => void;
}

/** One click signs in as the seeded admin. No credentials ride in the URL. */
const DevSignIn: Component<DevSignInProps> = (props) => {
  const signIn = async () => {
    props.onStart();
    const { error } = await authClient.signIn.email({ email: DEV_EMAIL, password: DEV_PASSWORD });
    if (error) {
      props.onError(error.message ?? 'Dev sign-in failed');
      return;
    }
    setLastAuthMethod('email');
    window.location.href = props.destination;
  };
  return (
    <button
      type="button"
      class="auth-form__submit"
      onClick={signIn}
      disabled={props.disabled}
      style="background:#f59e0b;color:#1f1400;font-weight:700;margin-bottom:0.75rem;"
    >
      ⚡ Sign in as dev, {DEV_EMAIL}
    </button>
  );
};

export default DevSignIn;
