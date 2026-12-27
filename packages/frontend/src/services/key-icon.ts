import { platformIcon } from 'manifest-shared';

/** The icon of a key with no platform, so every key name in the dashboard lines up behind an icon. */
export const KEY_FALLBACK_ICON = '/icons/key.svg';

/**
 * The icon shown next to a key's name: its platform's logo, or a generic key when
 * no platform was picked (Spec 01 made the platform optional).
 */
export function keyIcon(
  platform: string | null | undefined,
  category: string | null | undefined,
): string {
  return platformIcon(platform, category) ?? KEY_FALLBACK_ICON;
}
