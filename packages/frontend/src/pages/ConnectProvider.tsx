import type { Component } from 'solid-js';
import { Navigate, useSearchParams } from '@solidjs/router';
import type { ConnectPrefillState } from '../components/store/ConnectPanel.jsx';
import { PROVIDERS, type ProviderDef } from '../services/providers.js';
import { parseCustomProviderParams, parseProviderDeepLink } from '../services/routing-params.js';

const firstWayToPay = (provider: ProviderDef) => {
  if (provider.localOnly) return 'local';
  return provider.subscriptionOnly ? 'subscription' : 'api_key';
};

/**
 * `/connect-provider?provider=…`, the link other sites use to add a provider.
 * It opens the form on the Models page, whatever keys the account has.
 */
const ConnectProvider: Component = () => {
  const [params] = useSearchParams();
  const id = parseProviderDeepLink(params)?.providerId;
  const provider = PROVIDERS.find((candidate) => candidate.id === id);
  const view = () => {
    if (!id) return 'connect:custom';
    return provider ? `connect:${firstWayToPay(provider)}:${provider.id}` : 'add';
  };
  const state: ConnectPrefillState = {
    prefill: parseCustomProviderParams({ ...params, provider: 'custom' }) ?? undefined,
  };
  return <Navigate href={`/models?panel=${view()}`} state={state} />;
};

export default ConnectProvider;
