import { createSignal } from 'solid-js';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@solidjs/testing-library';
import type { PageBlock } from 'manifest-shared';
import { LayoutBar, PageGrid, PageOptionsMenu } from '../../src/components/PageLayoutControls.jsx';
import type { PageLayout } from '../../src/services/page-layout.js';

const BLOCKS: PageBlock[] = [
  { id: 'a', span: 12 },
  { id: 'b', span: 8 },
  { id: 'c', span: 4 },
];

function fakeLayout(
  options: { editing?: boolean; editable?: boolean; hidden?: PageBlock[]; dirty?: boolean } = {},
) {
  const [blocks, setBlocks] = createSignal(BLOCKS);
  const [editing, setEditing] = createSignal(options.editing ?? false);
  const [saving, setSaving] = createSignal(false);
  const actions = {
    edit: vi.fn(() => setEditing(true)),
    cancel: vi.fn(),
    save: vi.fn(async () => undefined),
    reset: vi.fn(),
    step: vi.fn(),
    drop: vi.fn(),
    resize: vi.fn(),
    hide: vi.fn(),
    add: vi.fn(),
  };
  const layout: PageLayout = {
    blocks,
    hidden: () => options.hidden ?? [],
    editable: () => options.editable ?? true,
    editing,
    dirty: () => options.dirty ?? false,
    saving,
    label: (id) => `Block ${id.toUpperCase()}`,
    span: (id) => blocks().find((block) => block.id === id)!.span,
    minSpan: () => 4,
    ...actions,
  };
  return { layout, setBlocks, setSaving, ...actions };
}

afterEach(() => vi.restoreAllMocks());

describe('PageOptionsMenu', () => {
  const gear = () => screen.getByRole('button', { name: 'Page options' });
  const item = () => screen.queryByRole('button', { name: 'Edit layout' });

  it('keeps "Edit layout" in the menu of a gear, and leaves once the mode is on', () => {
    const fake = fakeLayout();
    render(() => <PageOptionsMenu layout={fake.layout} />);
    expect(item()).toBeNull();
    fireEvent.click(gear());
    fireEvent.click(item()!);
    expect(fake.edit).toHaveBeenCalled();
    expect(screen.queryByRole('button')).toBeNull();
  });

  it('closes its menu on Escape, on an outside click and on a second click', () => {
    render(() => <PageOptionsMenu layout={fakeLayout().layout} />);
    fireEvent.click(gear());
    fireEvent.keyDown(document, { key: 'Enter' });
    fireEvent.click(item()!.parentElement!);
    expect(item()).not.toBeNull();
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(item()).toBeNull();
    fireEvent.click(gear());
    fireEvent.click(document.body);
    expect(item()).toBeNull();
    fireEvent.click(gear());
    fireEvent.click(gear());
    expect(item()).toBeNull();
  });

  it('is absent until the layout can be edited', () => {
    render(() => <PageOptionsMenu layout={fakeLayout({ editable: false }).layout} />);
    expect(screen.queryByRole('button')).toBeNull();
  });
});

describe('LayoutBar', () => {
  it('shows nothing outside the mode', () => {
    const { container } = render(() => <LayoutBar layout={fakeLayout().layout} />);
    expect(container.textContent).toBe('');
  });

  it('resets, cancels and saves, with Save off until something changed', () => {
    const fake = fakeLayout({ editing: true });
    render(() => <LayoutBar layout={fake.layout} />);
    expect(screen.getByRole('region', { name: 'Layout customization' })).toBeDefined();
    expect((screen.getByRole('button', { name: 'Save' }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(screen.getByRole('button', { name: 'Reset layout' }));
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(fake.reset).toHaveBeenCalled();
    expect(fake.cancel).toHaveBeenCalled();
    expect(screen.queryByText('Add a block:')).toBeNull();
  });

  it('saves a changed draft, and says so while it is on its way', () => {
    const fake = fakeLayout({ editing: true, dirty: true });
    render(() => <LayoutBar layout={fake.layout} />);
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    expect(fake.save).toHaveBeenCalled();
    fake.setSaving(true);
    expect((screen.getByRole('button', { name: 'Saving…' }) as HTMLButtonElement).disabled).toBe(
      true,
    );
  });

  it('offers the hidden blocks', () => {
    const fake = fakeLayout({ editing: true, hidden: [{ id: 'z', span: 6 }] });
    render(() => <LayoutBar layout={fake.layout} />);
    fireEvent.click(screen.getByRole('button', { name: 'Add Block Z' }));
    expect(fake.add).toHaveBeenCalledWith('z');
  });
});

describe('PageGrid', () => {
  const renderGrid = (fake = fakeLayout({ editing: true })) => {
    const result = render(() => (
      <PageGrid
        layout={fake.layout}
        blocks={{
          a: () => <p>content a</p>,
          b: () => <p>content b</p>,
        }}
      />
    ));
    const item = (id: string) =>
      result.container.querySelector<HTMLElement>(`[data-block="${id}"]`)!;
    return { ...fake, ...result, item };
  };

  it('puts the blocks in order at their widths, with no tools outside the mode', () => {
    const { container, item, setBlocks } = renderGrid(fakeLayout());
    expect(
      [...container.querySelectorAll('[data-block]')].map((el) => el.getAttribute('data-block')),
    ).toEqual(['a', 'b', 'c']);
    expect(item('a').style.getPropertyValue('--span')).toBe('12');
    expect(item('a').className).toBe('page-grid__item');
    expect(item('b').classList.contains('page-grid__item--medium')).toBe(true);
    expect(item('c').classList.contains('page-grid__item--narrow')).toBe(true);
    expect(item('a').textContent).toBe('content a');
    // A block with nothing to render stays empty.
    expect(item('c').textContent).toBe('');
    expect(container.querySelector('button')).toBeNull();
    expect(container.querySelector('.page-grid--editing')).toBeNull();

    // A width change keeps the content of the block mounted.
    const content = item('a').querySelector('p');
    setBlocks([{ id: 'a', span: 6 }, BLOCKS[1]!, BLOCKS[2]!]);
    expect(item('a').style.getPropertyValue('--span')).toBe('6');
    expect(item('a').querySelector('p')).toBe(content);
  });

  it('moves, resizes and hides a block from its toolbar', () => {
    const { step, resize, hide, container } = renderGrid();
    expect(container.querySelector('.page-grid--editing')).not.toBeNull();
    const button = (name: string) => screen.getByRole('button', { name }) as HTMLButtonElement;
    fireEvent.click(button('Move Block B earlier'));
    fireEvent.click(button('Move Block B later'));
    expect(step.mock.calls).toEqual([
      ['b', -1],
      ['b', 1],
    ]);
    fireEvent.click(button('Make Block B narrower'));
    fireEvent.click(button('Make Block B wider'));
    expect(resize.mock.calls).toEqual([
      ['b', 7],
      ['b', 9],
    ]);
    fireEvent.click(button('Hide Block B'));
    expect(hide).toHaveBeenCalledWith('b');
    // The ends: the first block cannot go earlier, the last one later; widths stop at their limits.
    expect(button('Move Block A earlier').disabled).toBe(true);
    expect(button('Move Block C later').disabled).toBe(true);
    expect(button('Make Block A wider').disabled).toBe(true);
    expect(button('Make Block C narrower').disabled).toBe(true);
  });

  it('resizes a block to the column under the pointer, within its limits', () => {
    const { resize, container, item } = renderGrid();
    const grid = container.querySelector<HTMLElement>('.page-grid')!;
    // 12 columns of 100px, no gap in jsdom.
    vi.spyOn(grid, 'getBoundingClientRect').mockReturnValue({ width: 1200 } as DOMRect);
    vi.spyOn(item('b'), 'getBoundingClientRect').mockReturnValue({ left: 100 } as DOMRect);
    const handle = screen.getByRole('separator', { name: 'Resize Block B' });
    fireEvent.pointerDown(handle);
    fireEvent.pointerMove(window, { clientX: 640 });
    expect(resize).toHaveBeenLastCalledWith('b', 5);
    fireEvent.pointerMove(window, { clientX: 150 });
    expect(resize).toHaveBeenLastCalledWith('b', 4);
    fireEvent.pointerMove(window, { clientX: 5000 });
    expect(resize).toHaveBeenLastCalledWith('b', 12);
    fireEvent.pointerUp(window);
    const calls = resize.mock.calls.length;
    fireEvent.pointerMove(window, { clientX: 640 });
    expect(resize).toHaveBeenCalledTimes(calls);
  });

  it('counts the gap of the grid in a column', () => {
    const { resize, container, item } = renderGrid();
    const grid = container.querySelector<HTMLElement>('.page-grid')!;
    grid.style.columnGap = '24px';
    // 12 columns of 78px and 11 gaps of 24px.
    vi.spyOn(grid, 'getBoundingClientRect').mockReturnValue({ width: 1200 } as DOMRect);
    vi.spyOn(item('b'), 'getBoundingClientRect').mockReturnValue({ left: 0 } as DOMRect);
    fireEvent.pointerDown(screen.getByRole('separator', { name: 'Resize Block B' }));
    fireEvent.pointerMove(window, { clientX: 588 });
    expect(resize).toHaveBeenLastCalledWith('b', 6);
    fireEvent.pointerUp(window);
  });

  it('drags a block onto another one, which marks where it will go', () => {
    const { drop, item } = renderGrid();
    const under = vi.fn<(x: number, y: number) => Element | null>();
    document.elementFromPoint = under;
    const handle = item('a').querySelector('.page-grid__handle')!;
    fireEvent.pointerDown(handle);
    expect(item('a').classList.contains('page-grid__item--dragged')).toBe(true);

    under.mockReturnValue(item('b').querySelector('p'));
    fireEvent.pointerMove(window, { clientX: 10, clientY: 10 });
    expect(item('b').classList.contains('page-grid__item--target')).toBe(true);
    // Over itself, or over nothing, no block is marked.
    under.mockReturnValue(item('a'));
    fireEvent.pointerMove(window, { clientX: 10, clientY: 10 });
    expect(item('a').classList.contains('page-grid__item--target')).toBe(false);
    under.mockReturnValue(null);
    fireEvent.pointerMove(window, { clientX: 10, clientY: 10 });
    expect(item('b').classList.contains('page-grid__item--target')).toBe(false);

    under.mockReturnValue(item('b'));
    fireEvent.pointerUp(window, { clientX: 10, clientY: 10 });
    expect(drop).toHaveBeenCalledWith('a', 'b');
    expect(item('a').classList.contains('page-grid__item--dragged')).toBe(false);

    // Released outside every block: nothing moves.
    fireEvent.pointerDown(handle);
    under.mockReturnValue(document.body);
    fireEvent.pointerUp(window, { clientX: 10, clientY: 10 });
    expect(drop).toHaveBeenCalledTimes(1);
  });
});
