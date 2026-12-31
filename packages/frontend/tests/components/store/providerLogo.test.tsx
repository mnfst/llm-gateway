import { render } from '@solidjs/testing-library';
import { describe, expect, it } from 'vitest';
import { makerLogo } from '../../../src/components/MakerLogo';
import ProviderLogo from '../../../src/components/store/ProviderLogo';

const sources = (container: HTMLElement) =>
  [...container.querySelectorAll('img')].map((img) => img.getAttribute('src'));

describe('ProviderLogo', () => {
  it('shows the logo of a maker the dashboard has no drawing for', () => {
    const { container } = render(() => <ProviderLogo id="aion-labs" name="Aion Labs" size={20} />);
    expect(sources(container)).toEqual(['/icons/makers/aionlabs.svg']);
    expect(container.querySelector('.provider-logo__letter')).toBeNull();
  });

  it('shows a logo for a light page and one for a dark page when the maker draws both', () => {
    const { container } = render(() => <ProviderLogo id="amazon" name="Amazon" size={20} />);
    expect(sources(container)).toEqual(['/icons/makers/aws.svg', '/icons/makers/aws-dark.svg']);
    expect([...container.querySelectorAll('img')].map((img) => img.className)).toEqual([
      'maker-logo--light',
      'maker-logo--dark',
    ]);
  });

  it('keeps the logo of a model in front of its maker, and a provider with its own drawing', () => {
    const model = render(() => (
      <ProviderLogo id="tencent" name="Tencent" size={16} model="claude-x" />
    ));
    expect(sources(model.container)).toEqual(['/icons/providers/claude.svg']);
    const provider = render(() => <ProviderLogo id="openai" name="OpenAI" size={16} named />);
    expect(provider.container.querySelector('svg')).not.toBeNull();
    expect(provider.container.querySelector('[role="img"]')?.getAttribute('aria-label')).toBe(
      'OpenAI',
    );
  });

  it('writes the first letter when nobody has a logo', () => {
    const { container } = render(() => <ProviderLogo id="scaledown" name="Scaledown" size={20} />);
    expect(container.querySelector('.provider-logo__letter')?.textContent).toBe('S');
    const unnamed = render(() => <ProviderLogo id="zz" name="" size={20} />);
    expect(unnamed.container.querySelector('.provider-logo__letter')?.textContent).toBe('Z');
  });
});

describe('makerLogo', () => {
  it('finds a maker by its id or by its name, however they are written', () => {
    expect(makerLogo('unknown', 'Aion Labs')).not.toBeNull();
    expect(makerLogo('AION-LABS', '')).not.toBeNull();
    expect(makerLogo('bytedance-seed', 'Bytedance Seed')).not.toBeNull();
  });

  it('answers nothing for a maker without a logo, never a near match', () => {
    expect(makerLogo('aion', 'Aion')).toBeNull();
    expect(makerLogo('', '')).toBeNull();
  });
});
