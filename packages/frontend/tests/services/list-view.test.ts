import { createRoot, createSignal } from 'solid-js';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mockGet = vi.fn();
const mockChange = vi.fn();
vi.mock('../../src/services/api/list-views.js', () => ({
  getListView: (...args: unknown[]) => mockGet(...args),
  changeListView: (...args: unknown[]) => mockChange(...args),
}));

import { createListView, type ListView } from '../../src/services/list-view.js';

const KEYS = [
  { tags: { team: 'a' }, agent_platform: 'openclaw' },
  { tags: { team: 'b', user: 'x' } },
];
const DEFAULT = [
  'key',
  'platform',
  'tag:team',
  'tag:user',
  'requests',
  'tokens',
  'cost',
  'last_active',
];
const ids = (view: ListView) => view.view().map((column) => column.id);
const tick = () => new Promise((resolve) => setTimeout(resolve, 0));
const comeBack = () => document.dispatchEvent(new Event('visibilitychange'));

function setup(extraTagNames?: () => string[]) {
  let dispose!: () => void;
  const [keys, setKeys] = createSignal<Array<Record<string, unknown>>>(KEYS);
  const listView = createRoot((d) => {
    dispose = d;
    return createListView({ list: 'keys', keys, extraTagNames });
  });
  return { listView, setKeys, dispose };
}

beforeEach(() => {
  mockGet.mockReset().mockResolvedValue(null);
  mockChange.mockReset().mockResolvedValue(undefined);
});

describe('createListView', () => {
  it('gives every tag name of the keys a column, and follows the keys', async () => {
    const { listView, setKeys, dispose } = setup();
    expect(listView.ready()).toBe(false);
    await tick();
    expect(mockGet).toHaveBeenCalledWith('keys');
    expect(listView.ready()).toBe(true);
    expect(ids(listView)).toEqual(DEFAULT);
    setKeys([{ tags: { client: 'acme' } }]);
    expect(ids(listView)).toEqual([
      'key',
      'tag:client',
      'requests',
      'tokens',
      'cost',
      'last_active',
    ]);
    dispose();
  });

  it('shows the saved arrangement, and still gives a new tag name its column', async () => {
    mockGet.mockResolvedValue({
      columns: [{ id: 'cost' }, { id: 'tag:team', label: 'Squad' }, { id: 'key' }],
      hidden: ['tag:user', 'tokens'],
    });
    const { listView, setKeys, dispose } = setup();
    await tick();
    const arranged = ids(listView).filter((id) => ['cost', 'tag:team', 'key'].includes(id));
    expect(arranged).toEqual(['cost', 'tag:team', 'key']);
    expect(ids(listView)).not.toContain('tag:user');
    expect(ids(listView)).not.toContain('tokens');
    expect(listView.view().map((column) => listView.label(column))).toEqual(
      expect.arrayContaining(['Cost', 'Squad', 'Key']),
    );
    setKeys([...KEYS, { tags: { client: 'acme' } }]);
    expect(ids(listView)).toContain('tag:client');
    dispose();
  });

  it('adds the tag names the keys no longer carry but the list still holds', async () => {
    const { listView, dispose } = setup(() => ['old']);
    await tick();
    expect(ids(listView)).toContain('tag:old');
    dispose();
  });

  it('shows the default columns when the saved view cannot be read', async () => {
    mockGet.mockRejectedValue(new Error('down'));
    const { listView, dispose } = setup();
    await tick();
    expect(listView.ready()).toBe(true);
    expect(ids(listView)).toEqual(DEFAULT);
    // Nothing can be arranged from a view nobody saw.
    expect(listView.editable()).toBe(false);
    listView.hide('cost');
    expect(ids(listView)).toEqual(DEFAULT);
    expect(mockChange).not.toHaveBeenCalled();
    dispose();
  });

  it('reads the view again when the page comes back, so a change an agent made shows', async () => {
    const { listView, dispose } = setup();
    // Nothing to read again before the first load is over.
    comeBack();
    expect(mockGet).toHaveBeenCalledTimes(1);
    await tick();
    mockGet.mockResolvedValue({ columns: [], hidden: ['tag:team'] });
    comeBack();
    await tick();
    expect(mockGet).toHaveBeenCalledTimes(2);
    expect(ids(listView)).not.toContain('tag:team');
    // A failed read keeps the columns as they were.
    mockGet.mockRejectedValue(new Error('down'));
    comeBack();
    await tick();
    expect(ids(listView)).not.toContain('tag:team');
    dispose();
    comeBack();
    expect(mockGet).toHaveBeenCalledTimes(3);
  });

  it('does not read again while the page is in the background', async () => {
    const { dispose } = setup();
    await tick();
    const state = vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden');
    comeBack();
    expect(mockGet).toHaveBeenCalledTimes(1);
    state.mockRestore();
    dispose();
  });

  it('hides a column at once, sends the action, and lists it as hidden', async () => {
    const { listView, dispose } = setup();
    expect(listView.editable()).toBe(false);
    await tick();
    expect(listView.editable()).toBe(true);
    expect(listView.hidden()).toEqual([]);
    expect(listView.isLocked('key')).toBe(true);
    expect(listView.isLocked('cost')).toBe(false);
    listView.hide('tag:team');
    expect(ids(listView)).not.toContain('tag:team');
    expect(listView.hidden()).toEqual([{ id: 'tag:team' }]);
    expect(mockChange.mock.calls).toEqual([['keys', { action: 'hide', column: 'tag:team' }]]);
    // A locked column stays, and nothing is sent for it.
    listView.hide('key');
    expect(mockChange).toHaveBeenCalledTimes(1);
    dispose();
  });

  it('brings a hidden column back as the last one, with two actions in order', async () => {
    mockGet.mockResolvedValue({ columns: [], hidden: ['tag:team'] });
    const { listView, dispose } = setup();
    await tick();
    listView.add('tag:team');
    expect(ids(listView).at(-1)).toBe('tag:team');
    expect(listView.hidden()).toEqual([]);
    await tick();
    await tick();
    expect(mockChange.mock.calls).toEqual([
      ['keys', { action: 'show', column: 'tag:team' }],
      ['keys', { action: 'move', column: 'tag:team', position: 'last' }],
    ]);
    dispose();
  });

  it('moves a column past its visible neighbour, and not past the ends', async () => {
    mockGet.mockResolvedValue({ columns: [], hidden: ['tag:team'] });
    const { listView, dispose } = setup();
    await tick();
    // "team" is hidden between the platform and "user": it is skipped.
    listView.move('tag:user', -1);
    expect(ids(listView).slice(0, 3)).toEqual(['key', 'tag:user', 'platform']);
    listView.move('tag:user', 1);
    expect(ids(listView).slice(0, 3)).toEqual(['key', 'platform', 'tag:user']);
    await tick();
    await tick();
    expect(mockChange.mock.calls).toEqual([
      ['keys', { action: 'move', column: 'tag:user', before: 'platform' }],
      ['keys', { action: 'move', column: 'tag:user', after: 'platform' }],
    ]);
    listView.move('key', -1);
    listView.move('last_active', 1);
    expect(mockChange).toHaveBeenCalledTimes(2);
    dispose();
  });

  it('keeps the columns as arranged here when a send fails, and sends the next one', async () => {
    mockChange.mockRejectedValueOnce(new Error('offline'));
    const { listView, dispose } = setup();
    await tick();
    listView.hide('cost');
    listView.hide('tokens');
    await tick();
    await tick();
    expect(mockChange).toHaveBeenCalledTimes(2);
    expect(ids(listView)).not.toContain('cost');
    expect(ids(listView)).not.toContain('tokens');
    dispose();
  });

  it('does not let a read that left before a change undo it', async () => {
    const { listView, dispose } = setup();
    await tick();
    let answer!: (saved: unknown) => void;
    mockGet.mockReturnValue(new Promise((resolve) => (answer = resolve)));
    comeBack();
    listView.hide('cost');
    answer(null);
    await tick();
    expect(ids(listView)).not.toContain('cost');
    // While a change is on its way, coming back reads nothing.
    let sent!: () => void;
    mockChange.mockReturnValue(new Promise<void>((resolve) => (sent = resolve)));
    listView.hide('tokens');
    const reads = mockGet.mock.calls.length;
    comeBack();
    expect(mockGet).toHaveBeenCalledTimes(reads);
    sent();
    await tick();
    // Once sent, the next read stands again.
    mockGet.mockResolvedValue({ columns: [], hidden: ['tag:user'] });
    comeBack();
    await tick();
    expect(ids(listView)).toContain('cost');
    expect(ids(listView)).not.toContain('tag:user');
    dispose();
  });
});
