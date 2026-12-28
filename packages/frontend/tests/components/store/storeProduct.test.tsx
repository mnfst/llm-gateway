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

const skillKind = (
  action: (() => { label: string; run: () => void } | null) | null,
  withTabs = true,
) =>
  ({
    kind: 'skill',
    parts: (item) => ({
      description: () => `A skill in ${item().steps} steps.`,
      facts: () => [
        { label: 'Steps', value: String(item().steps) },
        { label: 'Needs', value: item().features.join(', '), hint: 'What it reads' },
      ],
      action: action ?? (() => null),
      ...(withTabs && {
        tabs: () => [{ id: 'run', label: 'Runs', count: item().steps }],
        About: () => <p>Written by Acme.</p>,
        Tab: (tab: { id: string }) => <p>Tab {tab.id}</p>,
      }),
    }),
  }) as unknown as StoreKindDefinition<StoreItemBase>;

const show = (item: SkillItem, definition: StoreKindDefinition<StoreItemBase>) =>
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
    const run = vi.fn();
    show(
      skill(false),
      skillKind(() => ({ label: 'Get', run }), false),
    );
    expect(screen.getByRole('article', { name: 'Review a pull request' })).toBeTruthy();
    expect(screen.getByText('Acme')).toBeTruthy();
    expect(screen.getByText('A skill in 4 steps.')).toBeTruthy();
    expect(screen.getByText('Steps').nextElementSibling?.textContent).toBe('4');
    expect(screen.getByText('git').getAttribute('title')).toBe('What it reads');
    expect(screen.queryByRole('tablist')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Get' }));
    expect(run).toHaveBeenCalledOnce();
  });

  it('shows the tabs of the kind, with their count', () => {
    show(skill(true), skillKind(null));
    expect(screen.queryByRole('button', { name: /Get|Use/ })).toBeNull();
    expect(screen.getByText('Written by Acme.')).toBeTruthy();
    fireEvent.click(screen.getByRole('tab', { name: 'Runs 4' }));
    expect(screen.getByText('Tab run')).toBeTruthy();
    fireEvent.click(screen.getByRole('tab', { name: 'About' }));
    expect(screen.getByText('A skill in 4 steps.')).toBeTruthy();
  });
});

describe('store kinds', () => {
  it('lists the kinds that exist and no empty one', () => {
    expect(storeKindLinks()).toEqual([{ kind: 'model', label: 'Models', href: '/models' }]);
  });
});
