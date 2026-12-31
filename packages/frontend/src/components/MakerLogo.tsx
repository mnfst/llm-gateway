import type { JSX } from 'solid-js';
import { MAKER_LOGOS } from '../services/maker-logos.gen.js';

const key = (text: string) => text.toLowerCase().replace(/[^a-z0-9]/g, '');

/**
 * The logo of a company that makes models (AionLabs, Tencent, Upstage…), from
 * the files copied out of mnfst/awesome-ai-brand-logos. Null when it has none
 * there: a wrong logo is worse than a letter, so a name is matched whole.
 */
export function makerLogo(id: string, name: string, size: number = 16): JSX.Element | null {
  const logo = MAKER_LOGOS[key(id)] ?? MAKER_LOGOS[key(name)];
  if (!logo) return null;
  const image = (src: string, mode?: 'light' | 'dark') => (
    <img
      src={src}
      alt=""
      width={size}
      height={size}
      class={mode && `maker-logo--${mode}`}
      style={{ 'object-fit': 'contain' }}
      aria-hidden="true"
    />
  );
  if (!logo.dark) return image(logo.light);
  return (
    <>
      {image(logo.light, 'light')}
      {image(logo.dark, 'dark')}
    </>
  );
}
