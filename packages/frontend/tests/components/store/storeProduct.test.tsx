import { fireEvent, render, screen } from '@solidjs/testing-library';
import type { StoreItemBase } from 'manifest-shared';
import { describe, expect, it, vi } from 'vitest';
import StoreProduct, { type StoreKindDefinition } from '../../../src/components/store/StoreProduct';
import { storeKindLinks } from '../../../src/services/store-kinds';

/** A kind the store does not hold: the page must show it as it is. */
interface SkillItem extends Omit<StoreItemBase, 'kind'> {
  kind: 'skill';
  steps: number;
}

const skill = (active: boolean): SkillItem => ({
  kind: 'skill',
  id: 'acme/review-pr',
  name: 'Review a pull request',
  maker: 'acme',
  maker_name: 'Acme',
  active,
  features: ['git'],
  offers: [],
  steps: 4,
});

const skillKind = (get = vi.fn(), withTabs = true) =>
  ({
    kind: 'skill',
    parts: (item) => ({
      description: () => `A skill in ${item().steps} steps.`,
      facts: () => [
        { label: 'Steps', value: String(item().steps) },
        { label: 'Needs', value: item().features.join(', '), hint: 'What it reads' },
      ],
      get,
      ...(withTabs && {
        tabs: () => [{ id: 'run', label: 'Run it' }],
        About: () => <p>Written by Acme.</p>,
        Tab: (tab: { id: string }) => <p>Tab {tab.id}</p>,
      }),
    }),
  }) as unknown as StoreKindDefinition<StoreItemBase>;

const show = (item: SkillItem, definition = skillKind()) =>
  render(() => (
    <StoreProduct
      item={item as unknown as StoreItemBase}
      definition={definition}
      store={{} as never}
      panel={{} as never}
    />
  ));

describe('StoreProduct', () => {
  it('shows an item of another kind without a change to the page', () => {
    const get = vi.fn();
    show(skill(false), skillKind(get));
    expect(screen.getByRole('article', { name: 'Review a pull request' })).toBeTruthy();
    expect(screen.getByText('Acme')).toBeTruthy();
    expect(screen.getByText('A skill in 4 steps.')).toBeTruthy();
    expect(screen.getByText('Steps').nextElementSibling?.textContent).toBe('4');
    expect(screen.getByText('git').getAttribute('title')).toBe('What it reads');
    expect(screen.getByText('Written by Acme.')).toBeTruthy();
    expect(screen.queryByRole('tablist')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Get' }));
    expect(get).toHaveBeenCalledOnce();
  });

  it('says Use once the item is active, and opens its first tab', () => {
    show(skill(true));
    expect(screen.queryByRole('button', { name: 'Get' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Use' }));
    expect(screen.getByText('Tab run')).toBeTruthy();
    expect(screen.getByRole('tab', { name: 'Run it' }).getAttribute('aria-selected')).toBe('true');
    fireEvent.click(screen.getByRole('tab', { name: 'About' }));
    expect(screen.getByText('A skill in 4 steps.')).toBeTruthy();
  });

  it('shows no tab for a kind that has none', () => {
    show(skill(true), skillKind(vi.fn(), false));
    fireEvent.click(screen.getByRole('button', { name: 'Use' }));
    expect(screen.queryByRole('tablist')).toBeNull();
    expect(screen.getByText('A skill in 4 steps.')).toBeTruthy();
  });
});

describe('store kinds', () => {
  it('lists the kinds that exist and no empty one', () => {
    expect(storeKindLinks()).toEqual([{ kind: 'model', label: 'Models', href: '/models' }]);
  });
});
