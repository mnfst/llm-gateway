import { createRoot, createSignal } from 'solid-js';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mockGet = vi.fn();
const mockSave = vi.fn();
const mockReset = vi.fn();
vi.mock('../../src/services/api/list-views.js', () => ({
  getListView: (...args: unknown[]) => mockGet(...args),
  saveListView: (...args: unknown[]) => mockSave(...args),
  resetListView: (...args: unknown[]) => mockReset(...args),
}));

import { createListView, type ListView } from '../../src/services/list-view.js';

const COLUMNS = {
  base: ['key', 'tags', 'cost'],
  labels: { key: 'Key', tags: 'Tags', cost: 'Cost' },
  locked: ['key'],
};
const KEYS = [
  { tags: { team: 'a' }, agent_platform: 'openclaw' },
  { tags: { team: 'b', user: 'x' } },
];
const ids = (view: ListView) => view.view().map((column) => column.id);
const tick = () => new Promise((resolve) => setTimeout(resolve, 0));

function setup(extraTagNames?: () => string[]) {
  let dispose!: () => void;
  const [keys, setKeys] = createSignal(KEYS);
  const listView = createRoot((d) => {
    dispose = d;
    return createListView({ list: 'keys', columns: COLUMNS, keys, extraTagNames });
  });
  return { listView, setKeys, dispose };
}

beforeEach(() => {
  mockGet.mockReset().mockResolvedValue(null);
  mockSave.mockReset().mockResolvedValue(undefined);
  mockReset.mockReset().mockResolvedValue(undefined);
});

describe('createListView', () => {
  it('shows the default columns, which follow the keys, until a view is saved', async () => {
    const { listView, setKeys, dispose } = setup();
    expect(listView.ready()).toBe(false);
    await tick();
    expect(listView.ready()).toBe(true);
    expect(listView.customized()).toBe(false);
    expect(ids(listView)).toEqual(['key', 'platform', 'tag:team', 'tags', 'cost']);
    setKeys([{ tags: { team: 'a' } }]);
    expect(ids(listView)).toEqual(['key', 'tags', 'cost']);
    dispose();
  });

  it('shows the saved columns with their headings', async () => {
    mockGet.mockResolvedValue([{ id: 'key' }, { id: 'tag:team', label: 'Team' }]);
    const { listView, dispose } = setup();
    await tick();
    expect(mockGet).toHaveBeenCalledWith('keys');
    expect(listView.customized()).toBe(true);
    expect(listView.view().map((column) => listView.label(column))).toEqual(['Key', 'Team']);
    expect(listView.defaultLabel('tag:team')).toBe('team');
    expect(listView.isLocked('key')).toBe(true);
    expect(listView.isLocked('tag:team')).toBe(false);
    dispose();
  });

  it('shows the default columns, read-only, when the view fails to load', async () => {
    mockGet.mockRejectedValue(new Error('offline'));
    const { listView, dispose } = setup();
    await tick();
    expect(listView.ready()).toBe(true);
    expect(listView.editable()).toBe(false);
    expect(ids(listView)).toEqual(['key', 'platform', 'tag:team', 'tags', 'cost']);
    // The account may have a saved view: nothing may be saved over it.
    listView.hide('cost');
    listView.reset();
    await tick();
    expect(ids(listView)).toContain('cost');
    expect(mockSave).not.toHaveBeenCalled();
    expect(mockReset).not.toHaveBeenCalled();
    dispose();
  });

  it('takes no change while the saved view loads', async () => {
    mockGet.mockResolvedValue([{ id: 'key' }, { id: 'tag:user' }]);
    const { listView, dispose } = setup();
    expect(listView.editable()).toBe(false);
    listView.hide('cost');
    listView.reset();
    await tick();
    expect(listView.editable()).toBe(true);
    expect(ids(listView)).toEqual(['key', 'tag:user']);
    expect(mockSave).not.toHaveBeenCalled();
    expect(mockReset).not.toHaveBeenCalled();
    dispose();
  });

  it('saves the changes of the columns', async () => {
    const { listView, dispose } = setup();
    await tick();
    listView.hide('platform');
    expect(ids(listView)).toEqual(['key', 'tag:team', 'tags', 'cost']);
    expect(listView.customized()).toBe(true);
    expect(mockSave).toHaveBeenCalledWith('keys', listView.view());
    await tick();
    listView.rename('tag:team', 'Team');
    await tick();
    expect(mockSave).toHaveBeenCalledTimes(2);
    expect(mockSave).toHaveBeenLastCalledWith('keys', [
      { id: 'key' },
      { id: 'tag:team', label: 'Team' },
      { id: 'tags' },
      { id: 'cost' },
    ]);
    // The same heading again changes nothing.
    listView.rename('tag:team', ' Team ');
    await tick();
    expect(mockSave).toHaveBeenCalledTimes(2);
    dispose();
  });

  it('sends one request at a time and ends on the latest arrangement', async () => {
    let release!: () => void;
    mockSave.mockImplementationOnce(() => new Promise<void>((resolve) => (release = resolve)));
    const { listView, dispose } = setup();
    await tick();
    listView.hide('platform');
    listView.show('tag:user');
    listView.move('cost', -1);
    listView.moveTo('tag:user', 'key');
    // The first save is still on its way: the three others wait as one.
    expect(mockSave).toHaveBeenCalledTimes(1);
    release();
    await tick();
    expect(mockSave).toHaveBeenCalledTimes(2);
    expect(mockSave).toHaveBeenLastCalledWith('keys', listView.view());
    expect(ids(listView)).toEqual(['tag:user', 'key', 'tag:team', 'cost', 'tags']);
    dispose();
  });

  it('ends on the change that follows a reset', async () => {
    let release!: () => void;
    mockGet.mockResolvedValue([{ id: 'key' }]);
    mockReset.mockImplementationOnce(() => new Promise<void>((resolve) => (release = resolve)));
    const { listView, dispose } = setup();
    await tick();
    listView.reset();
    listView.hide('cost');
    expect(mockSave).not.toHaveBeenCalled();
    release();
    await tick();
    expect(mockReset).toHaveBeenCalledTimes(1);
    expect(mockSave).toHaveBeenCalledTimes(1);
    expect(mockSave).toHaveBeenLastCalledWith('keys', listView.view());
    expect(ids(listView)).not.toContain('cost');
    dispose();
  });

  it('saves nothing when a change leaves the columns as they are', async () => {
    const { listView, dispose } = setup();
    await tick();
    listView.move('key', -1);
    listView.show('cost');
    expect(mockSave).not.toHaveBeenCalled();
    dispose();
  });

  it('keeps the columns as arranged when the save fails', async () => {
    mockSave.mockRejectedValue(new Error('reported'));
    const { listView, dispose } = setup();
    await tick();
    listView.hide('cost');
    await tick();
    expect(ids(listView)).not.toContain('cost');
    dispose();
  });

  it('resets to the default columns', async () => {
    mockGet.mockResolvedValue([{ id: 'key' }]);
    mockReset.mockRejectedValue(new Error('reported'));
    const { listView, dispose } = setup();
    await tick();
    listView.reset();
    await tick();
    expect(mockReset).toHaveBeenCalledWith('keys');
    expect(listView.customized()).toBe(false);
    expect(ids(listView)).toEqual(['key', 'platform', 'tag:team', 'tags', 'cost']);
    dispose();
  });

  it('offers the tag names of the keys and the extra ones as columns', async () => {
    const { listView, dispose } = setup(() => ['client', 'team']);
    await tick();
    expect(listView.choices().map((choice) => [choice.id, choice.visible])).toEqual([
      ['key', true],
      ['platform', true],
      ['tag:team', true],
      ['tags', true],
      ['cost', true],
      ['tag:client', false],
      ['tag:user', false],
    ]);
    dispose();
  });
});
