import { createSignal, Match, Switch, type Component } from 'solid-js';
import type { AuthType } from 'manifest-shared';
import type { Connection } from '../../services/connections.js';
import { PROVIDERS } from '../../services/providers.js';
import AnthropicOAuthDetailView from '../AnthropicOAuthDetailView.jsx';
import CopilotDeviceLogin from '../CopilotDeviceLogin.jsx';
import DeviceCodeDetailView from '../DeviceCodeDetailView.jsx';
import OAuthDetailView from '../OAuthDetailView.jsx';

/** Whether the connection is made by signing in. Other subscriptions are a key to paste. */
export function signsIn(connection: Connection): boolean {
  const provider = PROVIDERS.find((p) => p.id === connection.provider);
  return (
    connection.authType === 'subscription' &&
    !!provider?.subscriptionAuthMode &&
    provider.subscriptionAuthMode !== 'token'
  );
}

export interface SignInAgainProps {
  connection: Connection;
  /** The key the call goes through. The connection keeps its name, its history and its routes. */
  agentName: string;
  onDone: () => void;
}

/** The provider's own sign-in, aimed at a connection the account already has. */
const SignInAgain: Component<SignInAgainProps> = (props) => {
  const [busy, setBusy] = createSignal(false);
  const [selectedAuthType] = createSignal<AuthType>('subscription');
  const provider = PROVIDERS.find((p) => p.id === props.connection.provider)!;
  // The forms show their sign-in button for a provider that is not connected.
  const form = {
    provDef: provider,
    provId: provider.id,
    agentName: props.agentName,
    label: props.connection.label,
    connected: () => false,
    selectedAuthType,
    busy,
    setBusy,
    onBack: props.onDone,
    onUpdate: props.onDone,
    onClose: props.onDone,
  };
  const copilot = {
    onBack: props.onDone,
    onConnected: props.onDone,
    onDisconnected: props.onDone,
  };

  return (
    <div class="replace-key">
      <p>The connection keeps its name, its models, its routes and its history.</p>
      <Switch fallback={<DeviceCodeDetailView {...form} />}>
        <Match when={provider.deviceLogin}>
          <CopilotDeviceLogin
            agentName={props.agentName}
            label={props.connection.label}
            connected={false}
            {...copilot}
          />
        </Match>
        <Match when={provider.subscriptionAuthMode === 'popup_oauth'}>
          {/* The provider list says nothing new here: only the sign-in itself ends this. */}
          <OAuthDetailView {...form} onPollProviders={() => {}} />
        </Match>
        <Match when={provider.subscriptionAuthMode === 'popup_paste'}>
          <AnthropicOAuthDetailView {...form} />
        </Match>
      </Switch>
    </div>
  );
};

export default SignInAgain;
