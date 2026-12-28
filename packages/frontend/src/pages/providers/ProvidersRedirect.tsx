import { Navigate, useLocation } from '@solidjs/router';
import { createResource, Show, type Component } from 'solid-js';
import type { AuthType } from 'manifest-shared';
import { checkIsSelfHosted } from '../../services/setup-status.js';

/** What each former providers page listed. */
const PAGES: Record<string, AuthType> = {
  subscriptions: 'subscription',
  'usage-based': 'api_key',
  local: 'local',
};

const CONNECTIONS = '/providers/connections/';

/** Where a former /providers address lives now: the Models page, or a connection's own page. */
export function providersHref(pathname: string, search: string, selfHosted: boolean): string {
  if (pathname.startsWith(CONNECTIONS)) {
    return `/models/connections/${pathname.slice(CONNECTIONS.length)}${search}`;
  }
  const type = PAGES[pathname.split('/')[2] ?? ''];
  // A cloud install lists no local model: that filter would show an empty page.
  const kept = type === 'local' && !selfHosted ? undefined : type;
  if (new URLSearchParams(search).get('add') === 'true') {
    return kept ? `/models?panel=add:${kept}` : '/models?panel=add';
  }
  return kept ? `/models?type=${kept}` : '/models';
}

const ProvidersRedirect: Component = () => {
  const location = useLocation();
  const [selfHosted] = createResource(checkIsSelfHosted);
  return (
    <Show when={selfHosted() !== undefined}>
      <Navigate href={providersHref(location.pathname, location.search, selfHosted()!)} />
    </Show>
  );
};

export default ProvidersRedirect;
