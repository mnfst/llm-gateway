import { createRoot, createSignal } from 'solid-js';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mockGet = vi.fn();
vi.mock('../../src/services/api/list-views.js', () => ({
  getListView: (...args: unknown[]) => mockGet(...args),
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
});
