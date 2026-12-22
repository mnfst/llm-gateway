import { createRoot, createSignal } from 'solid-js';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mockGet = vi.fn();
const mockChange = vi.fn();
const mockReset = vi.fn();
vi.mock('../../src/services/api/list-views.js', () => ({
  getListView: (...args: unknown[]) => mockGet(...args),
  changeListView: (...args: unknown[]) => mockChange(...args),
  resetListView: (...args: unknown[]) => mockReset(...args),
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
  mockReset.mockReset().mockResolvedValue(undefined);
});

describe('createListView', () => {
  it('gives every tag name of the keys a column, and follows the keys', async () => {
    const { listView, setKeys, dispose } = setup();
    expect(listView.ready()).toBe(false);
    await tick();
    expect(mockGet).toHaveBeenCalledWith('keys');
    expect(listView.ready()).toBe(true);
    expect(listView.customized()).toBe(false);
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
      columns: [{ id: 'tag:team', label: 'Team' }, { id: 'key' }],
      hidden: ['tag:user', 'tags', 'requests', 'tokens', 'cost', 'last_active', 'platform'],
    });
    const { listView, setKeys, dispose } = setup();
    await tick();
    expect(listView.customized()).toBe(true);
    expect(listView.view().map((column) => listView.label(column))).toEqual(['Team', 'Key']);
    expect(listView.defaultLabel('tag:team')).toBe('team');
    expect(listView.isLocked('key')).toBe(true);
    expect(listView.isLocked('tag:team')).toBe(false);
    // A key gets a tag nobody had: its column comes, the hidden one stays hidden.
    setKeys([...KEYS, { tags: { workflow: 'links' } }]);
    expect(ids(listView)).toEqual(['tag:team', 'tag:workflow', 'key']);
    dispose();
  });

  it('shows the default columns, read-only, when the view fails to load', async () => {
    mockGet.mockRejectedValue(new Error('offline'));
    const { listView, dispose } = setup();
    await tick();
    expect(listView.ready()).toBe(true);
    expect(listView.editable()).toBe(false);
    expect(ids(listView)).toEqual(DEFAULT);
    // The account may have arranged the list: nothing may be sent blind.
    listView.hide('cost');
    listView.reset();
    await tick();
    expect(ids(listView)).toContain('cost');
    expect(mockChange).not.toHaveBeenCalled();
    expect(mockReset).not.toHaveBeenCalled();
    dispose();
  });

  it('takes no change while the saved view loads', async () => {
    mockGet.mockResolvedValue({ columns: [{ id: 'key' }], hidden: ['cost'] });
    const { listView, dispose } = setup();
    expect(listView.editable()).toBe(false);
    listView.hide('tokens');
    listView.reset();
    await tick();
    expect(listView.editable()).toBe(true);
    expect(ids(listView)).not.toContain('cost');
    expect(ids(listView)).toContain('tokens');
    expect(mockChange).not.toHaveBeenCalled();
    expect(mockReset).not.toHaveBeenCalled();
    dispose();
  });

  it('applies a change at once and sends it as one action', async () => {
    const { listView, dispose } = setup();
    await tick();
    listView.hide('tag:user');
    expect(ids(listView)).not.toContain('tag:user');
    expect(listView.customized()).toBe(true);
    expect(mockChange).toHaveBeenLastCalledWith('keys', { action: 'hide', column: 'tag:user' });
    await tick();
    listView.show('tag:user');
    expect(ids(listView)).toContain('tag:user');
    expect(mockChange).toHaveBeenLastCalledWith('keys', { action: 'show', column: 'tag:user' });
    await tick();
    listView.rename('tag:team', 'Team');
    expect(listView.label(listView.view()[2]!)).toBe('Team');
    expect(mockChange).toHaveBeenLastCalledWith('keys', {
      action: 'rename',
      column: 'tag:team',
      label: 'Team',
    });
    await tick();
    expect(mockChange).toHaveBeenCalledTimes(3);
    dispose();
  });

  it('moves a column among the visible ones', async () => {
    const { listView, dispose } = setup();
    await tick();
    listView.move('cost', -1);
    await tick();
    expect(mockChange).toHaveBeenLastCalledWith('keys', {
      action: 'move',
      column: 'cost',
      before: 'tokens',
    });
    listView.move('key', 1);
    await tick();
    expect(mockChange).toHaveBeenLastCalledWith('keys', {
      action: 'move',
      column: 'key',
      after: 'platform',
    });
    expect(ids(listView).slice(0, 2)).toEqual(['platform', 'key']);
    // A column dropped on another takes its place, from either side.
    listView.moveTo('last_active', 'platform');
    await tick();
    expect(mockChange).toHaveBeenLastCalledWith('keys', {
      action: 'move',
      column: 'last_active',
      before: 'platform',
    });
    listView.moveTo('last_active', 'tag:team');
    await tick();
    expect(mockChange).toHaveBeenLastCalledWith('keys', {
      action: 'move',
      column: 'last_active',
      after: 'tag:team',
    });
    expect(ids(listView).slice(0, 4)).toEqual(['platform', 'key', 'tag:team', 'last_active']);
    dispose();
  });

  it('sends nothing when a change leaves the columns as they are, or cannot be done', async () => {
    const { listView, dispose } = setup();
    await tick();
    listView.move('key', -1);
    listView.move('last_active', 1);
    listView.show('cost');
    listView.rename('cost', ' Cost ');
    listView.hide('key');
    listView.hide('tag:nope');
    expect(mockChange).not.toHaveBeenCalled();
    expect(listView.customized()).toBe(false);
    dispose();
  });

  it('sends the changes one at a time, in order, and keeps going after a failure', async () => {
    let release!: () => void;
    mockChange
      .mockImplementationOnce(() => new Promise<void>((resolve) => (release = resolve)))
      .mockRejectedValueOnce(new Error('reported'));
    const { listView, dispose } = setup();
    await tick();
    listView.hide('platform');
    listView.hide('tokens');
    listView.hide('cost');
    // The first is still on its way: the others wait their turn.
    expect(mockChange).toHaveBeenCalledTimes(1);
    release();
    await tick();
    expect(mockChange.mock.calls.map(([, action]) => action.column)).toEqual([
      'platform',
      'tokens',
      'cost',
    ]);
    expect(ids(listView)).toEqual(['key', 'tag:team', 'tag:user', 'requests', 'last_active']);
    dispose();
  });

  it('resets to the columns of a list nobody arranged, then takes the next change', async () => {
    let release!: () => void;
    mockGet.mockResolvedValue({ columns: [{ id: 'key' }], hidden: ['cost', 'tag:team'] });
    mockReset.mockImplementationOnce(() => new Promise<void>((resolve) => (release = resolve)));
    const { listView, dispose } = setup();
    await tick();
    listView.reset();
    expect(listView.customized()).toBe(false);
    expect(ids(listView)).toEqual(DEFAULT);
    listView.hide('cost');
    expect(mockChange).not.toHaveBeenCalled();
    release();
    await tick();
    expect(mockReset).toHaveBeenCalledWith('keys');
    expect(mockChange).toHaveBeenCalledWith('keys', { action: 'hide', column: 'cost' });
    dispose();
  });

  it('offers every column in the Columns menu, the hidden ones last', async () => {
    const { listView, dispose } = setup(() => ['client', 'team']);
    await tick();
    expect(listView.choices().map((choice) => [choice.id, choice.visible])).toEqual([
      ['key', true],
      ['platform', true],
      ['tag:client', true],
      ['tag:team', true],
      ['tag:user', true],
      ['requests', true],
      ['tokens', true],
      ['cost', true],
      ['last_active', true],
      ['tags', false],
    ]);
    dispose();
  });

  it('reads the view again when the page comes back to the front', async () => {
    const { listView, dispose } = setup();
    comeBack();
    await tick();
    // Not before the first load answered.
    expect(mockGet).toHaveBeenCalledTimes(1);
    mockGet.mockResolvedValue({ columns: [{ id: 'key' }], hidden: ['cost'] });
    comeBack();
    await tick();
    // An agent hid a column meanwhile.
    expect(ids(listView)).not.toContain('cost');
    // A failed read keeps what is on screen, and editable.
    mockGet.mockRejectedValue(new Error('offline'));
    comeBack();
    await tick();
    expect(listView.editable()).toBe(true);
    expect(ids(listView)).not.toContain('cost');
    dispose();
    comeBack();
    expect(mockGet).toHaveBeenCalledTimes(3);
  });

  it('keeps a change made while a read is on its way, or being sent', async () => {
    let answer!: (saved: unknown) => void;
    const { listView, dispose } = setup();
    await tick();
    mockGet.mockImplementationOnce(() => new Promise((resolve) => (answer = resolve)));
    comeBack();
    listView.hide('cost');
    await tick();
    // The read left before the change: what it brings is older.
    answer(null);
    await tick();
    expect(ids(listView)).not.toContain('cost');

    // No read starts while a change is being sent.
    let release!: () => void;
    mockChange.mockImplementationOnce(() => new Promise<void>((resolve) => (release = resolve)));
    listView.hide('tokens');
    comeBack();
    expect(mockGet).toHaveBeenCalledTimes(2);
    release();
    await tick();

    // A read that answers while a change is being sent is dropped too.
    Object.defineProperty(document, 'visibilityState', { value: 'hidden', configurable: true });
    comeBack();
    expect(mockGet).toHaveBeenCalledTimes(2);
    Object.defineProperty(document, 'visibilityState', { value: 'visible', configurable: true });
    dispose();
  });
});
