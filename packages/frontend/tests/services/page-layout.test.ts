import { createRoot } from 'solid-js';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mockGet = vi.fn();
const mockSave = vi.fn();
vi.mock('../../src/services/api/page-layouts.js', () => ({
  getPageLayout: (...args: unknown[]) => mockGet(...args),
  savePageLayout: (...args: unknown[]) => mockSave(...args),
}));

import { createPageLayout, type PageLayout } from '../../src/services/page-layout.js';

const DEFAULT = ['stats', 'chart', 'recent_requests', 'model_usage', 'providers', 'keys'];
const ids = (layout: PageLayout) => layout.blocks().map((block) => block.id);
const tick = () => new Promise((resolve) => setTimeout(resolve, 0));
const comeBack = () => document.dispatchEvent(new Event('visibilitychange'));

function setup() {
  let dispose!: () => void;
  const layout = createRoot((d) => {
    dispose = d;
    return createPageLayout('overview');
  });
  return { layout, dispose };
}

async function editing() {
  const made = setup();
  await tick();
  made.layout.edit();
  return made;
}

beforeEach(() => {
  mockGet.mockReset().mockResolvedValue(null);
  mockSave.mockReset().mockResolvedValue(undefined);
});

describe('createPageLayout', () => {
  it('shows the default blocks, and cannot be edited until the layout has loaded', async () => {
    const { layout, dispose } = setup();
    expect(ids(layout)).toEqual(DEFAULT);
    expect(layout.editable()).toBe(false);
    layout.edit();
    expect(layout.editing()).toBe(false);
    await tick();
    expect(layout.editable()).toBe(true);
    expect(layout.label('chart')).toBe('Usage chart');
    expect(layout.span('chart')).toBe(12);
    expect(layout.minSpan('chart')).toBe(6);
    // A block the page does not have.
    expect(layout.span('nope')).toBe(12);
    expect(layout.minSpan('nope')).toBe(1);
    dispose();
  });

  it('shows the saved layout', async () => {
    mockGet.mockResolvedValue({ blocks: [{ id: 'chart', span: 8 }], hidden: ['keys'] });
    const { layout, dispose } = setup();
    await tick();
    // "stats" was not saved: it takes its default place, first.
    expect(ids(layout)).toEqual(['stats', 'chart', 'recent_requests', 'model_usage', 'providers']);
    expect(layout.span('chart')).toBe(8);
    expect(layout.hidden().map((block) => block.id)).toEqual(['keys']);
    dispose();
  });

  it('stays read-only when the layout fails to load', async () => {
    mockGet.mockRejectedValue(new Error('offline'));
    const { layout, dispose } = setup();
    await tick();
    expect(layout.editable()).toBe(false);
    expect(ids(layout)).toEqual(DEFAULT);
    dispose();
  });

  it('changes nothing outside the mode', async () => {
    const { layout, dispose } = setup();
    await tick();
    layout.hide('keys');
    layout.reset();
    await layout.save();
    expect(ids(layout)).toEqual(DEFAULT);
    expect(mockSave).not.toHaveBeenCalled();
    dispose();
  });

  it('keeps every change in a draft that Cancel drops', async () => {
    const { layout, dispose } = await editing();
    expect(layout.editing()).toBe(true);
    expect(layout.dirty()).toBe(false);
    layout.hide('keys');
    layout.resize('chart', 6);
    expect(layout.dirty()).toBe(true);
    expect(ids(layout)).not.toContain('keys');
    expect(layout.span('chart')).toBe(6);
    layout.cancel();
    expect(layout.editing()).toBe(false);
    expect(layout.dirty()).toBe(false);
    expect(ids(layout)).toEqual(DEFAULT);
    expect(mockSave).not.toHaveBeenCalled();
    dispose();
  });

  it('saves the whole draft, then leaves the mode', async () => {
    const { layout, dispose } = await editing();
    layout.resize('chart', 6);
    // A width the block cannot take is ignored.
    layout.resize('chart', 2);
    layout.hide('keys');
    let sent!: () => void;
    mockSave.mockReturnValue(new Promise<void>((resolve) => (sent = resolve)));
    const saving = layout.save();
    expect(layout.saving()).toBe(true);
    // A second click while it is on its way sends nothing more.
    await layout.save();
    sent();
    await saving;
    expect(mockSave).toHaveBeenCalledTimes(1);
    const [page, body] = mockSave.mock.calls[0]!;
    expect(page).toBe('overview');
    expect(body.hidden).toEqual(['keys']);
    expect(body.blocks.map((block: { id: string }) => block.id)).toEqual(DEFAULT);
    expect(body.blocks[1]).toEqual({ id: 'chart', span: 6 });
    expect(layout.saving()).toBe(false);
    expect(layout.editing()).toBe(false);
    expect(layout.span('chart')).toBe(6);
    expect(ids(layout)).not.toContain('keys');
    dispose();
  });

  it('keeps the draft open when the save fails', async () => {
    const { layout, dispose } = await editing();
    layout.hide('keys');
    mockSave.mockRejectedValue(new Error('offline'));
    await layout.save();
    expect(layout.editing()).toBe(true);
    expect(layout.saving()).toBe(false);
    expect(layout.dirty()).toBe(true);
    dispose();
  });

  it('moves a block one place among the visible ones, and not past the ends', async () => {
    mockGet.mockResolvedValue({ blocks: [], hidden: ['chart'] });
    const { layout, dispose } = await editing();
    // "chart" is hidden between "stats" and "recent_requests": it is skipped.
    layout.step('recent_requests', -1);
    expect(ids(layout).slice(0, 2)).toEqual(['recent_requests', 'stats']);
    layout.step('recent_requests', 1);
    expect(ids(layout).slice(0, 2)).toEqual(['stats', 'recent_requests']);
    layout.step('stats', -1);
    layout.step('keys', 1);
    expect(ids(layout)).toEqual(['stats', 'recent_requests', 'model_usage', 'providers', 'keys']);
    dispose();
  });

  it('gives a dropped block the place of the block it is dropped on', async () => {
    const { layout, dispose } = await editing();
    layout.drop('stats', 'recent_requests');
    expect(ids(layout).slice(0, 3)).toEqual(['chart', 'recent_requests', 'stats']);
    layout.drop('keys', 'chart');
    expect(ids(layout)[0]).toBe('keys');
    const before = ids(layout);
    layout.drop('keys', 'keys');
    layout.drop('keys', 'nope');
    layout.drop('nope', 'keys');
    expect(ids(layout)).toEqual(before);
    dispose();
  });

  it('brings a hidden block back as the last one, and resets to the default layout', async () => {
    mockGet.mockResolvedValue({ blocks: [{ id: 'chart', span: 6 }], hidden: ['stats'] });
    const { layout, dispose } = await editing();
    layout.add('stats');
    expect(ids(layout).at(-1)).toBe('stats');
    expect(layout.hidden()).toEqual([]);
    layout.reset();
    expect(ids(layout)).toEqual(DEFAULT);
    expect(layout.span('chart')).toBe(12);
    expect(layout.dirty()).toBe(true);
    dispose();
  });

  it('reads the layout again when the page comes back, unless a draft is open', async () => {
    const { layout, dispose } = setup();
    await tick();
    mockGet.mockResolvedValue({ blocks: [], hidden: ['keys'] });
    comeBack();
    await tick();
    expect(ids(layout)).not.toContain('keys');

    layout.edit();
    const reads = mockGet.mock.calls.length;
    comeBack();
    expect(mockGet).toHaveBeenCalledTimes(reads);
    layout.cancel();

    // A read that left before the mode opened does not replace what the draft started from.
    let answer!: (saved: unknown) => void;
    mockGet.mockReturnValue(new Promise((resolve) => (answer = resolve)));
    comeBack();
    layout.edit();
    answer(null);
    await tick();
    layout.cancel();
    expect(ids(layout)).not.toContain('keys');

    Object.defineProperty(document, 'visibilityState', { value: 'hidden', configurable: true });
    const hiddenReads = mockGet.mock.calls.length;
    comeBack();
    expect(mockGet).toHaveBeenCalledTimes(hiddenReads);
    Object.defineProperty(document, 'visibilityState', { value: 'visible', configurable: true });
    dispose();
    comeBack();
    expect(mockGet).toHaveBeenCalledTimes(hiddenReads);
  });
});
