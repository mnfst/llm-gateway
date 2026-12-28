import type { JSX } from 'solid-js';
import type { ModelRoute } from 'manifest-shared';
import type { CustomProviderData } from '../../services/api.js';
import { customProviderColor } from '../../services/formatters.js';
import { resolveProviderId, stripCustomPrefix } from '../../services/routing-utils.js';
import { customProviderLogo, providerIcon } from '../ProviderIcon.js';
import { IconModel } from './icons.js';

function customIcon(
  route: ModelRoute,
  customProviders: CustomProviderData[],
  size: number,
): JSX.Element {
  const provider = customProviders.find((c) => `custom:${c.id}` === route.provider);
  const name = provider?.name ?? 'Custom';
  const logo = provider
    ? customProviderLogo(provider.name, size, provider.base_url, stripCustomPrefix(route.model))
    : null;
  if (logo) return logo;
  return (
    <span
      class="wf-route-letter"
      style={{
        background: customProviderColor(name),
        width: `${size}px`,
        height: `${size}px`,
        'font-size': `${Math.round(size * 0.55)}px`,
      }}
    >
      {name.charAt(0).toUpperCase()}
    </span>
  );
}

/** Provider logo for a route; a neutral icon when no model is chosen yet. */
export function routeIcon(
  route: ModelRoute | null,
  customProviders: CustomProviderData[],
  size = 20,
): JSX.Element {
  if (!route) return <IconModel size={size} />;
  if (route.provider.startsWith('custom:')) return customIcon(route, customProviders, size);
  const id = resolveProviderId(route.provider) ?? route.provider;
  return providerIcon(id, size) ?? <IconModel size={size} />;
}
