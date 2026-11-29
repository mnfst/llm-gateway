import { type Component } from 'solid-js';
import { type CustomProviderData, type RoutingProvider } from '../services/api.js';
import type { CustomProviderPrefill, ProviderDeepLink } from '../services/routing-params.js';
import ProviderSelectContent from './ProviderSelectContent.js';

interface Props {
  agentName: string;
  providers: RoutingProvider[];
  customProviders?: CustomProviderData[];
  customProviderPrefill?: CustomProviderPrefill | null;
  providerDeepLink?: ProviderDeepLink | null;
  initialTab?: 'subscription' | 'api_key' | 'local';
  onClose: () => void;
  onUpdate: () => void | Promise<void>;
  onPollProviders?: () => void | Promise<void>;
}

const ProviderSelectModal: Component<Props> = (props) => {
  return (
    <div
      class="modal-overlay"
      onClick={(e) => {
        if (e.target === e.currentTarget) props.onClose();
      }}
      onKeyDown={(e) => {
        if (e.key === 'Escape') props.onClose();
      }}
    >
      <div
        class="modal-card"
        style="max-width: 480px; padding: 0; max-height: calc(100vh - 64px); overflow-x: hidden; overflow-y: auto;"
        role="dialog"
        aria-modal="true"
        aria-labelledby="provider-modal-title"
      >
        <ProviderSelectContent
          agentName={props.agentName}
          providers={props.providers}
          customProviders={props.customProviders}
          customProviderPrefill={props.customProviderPrefill}
          providerDeepLink={props.providerDeepLink}
          initialTab={props.initialTab}
          onUpdate={props.onUpdate}
          onPollProviders={props.onPollProviders}
          onClose={props.onClose}
        />
      </div>
    </div>
  );
};

export default ProviderSelectModal;
