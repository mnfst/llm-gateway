import type { ConnectionModel, ConnectionModels, ModelItem } from 'manifest-shared';
import { createRoot } from 'solid-js';
import { describe, expect, it } from 'vitest';
import { choiceRows, createModelChoice } from '../../src/services/model-choice';

const model = (id: string, active = true, is_new = false): ConnectionModel => ({
  id,
  name: id.toUpperCase(),
  active,
  is_new,
});
const saved = (over: Partial<ConnectionModels> = {}): ConnectionModels => ({
  connection_id: 'c1',
  provider: 'openai',
  auth_type: 'api_key',
  label: 'Default',
  all: false,
  initial: ['b'],
  models: [model('a'), model('b', false), model('c', false), model('d', false, true)],
  ...over,
});
const item = (id: string, features: string[], connection = 'c1') =>
  ({
    name: id,
    maker_name: 'Acme',
    features,
    offers: [{ model: id, connections: [{ id: connection }] }],
  }) as unknown as ModelItem;
const ITEMS = [item('a', ['tools']), item('b', ['tools', 'reasoning']), item('c', [], 'c9')];

const make = (over: Partial<ConnectionModels> = {}) =>
  createRoot(() => {
    const data = saved(over);
    const rows = choiceRows(data, ITEMS);
    return { rows, choice: createModelChoice(data, () => rows) };
  });
const shownIds = (choice: ReturnType<typeof make>['choice']) => choice.shown().map((r) => r.id);

describe('choiceRows', () => {
  it('puts the model asked for first, then the new ones, with what the store knows', () => {
    const rows = choiceRows(saved(), ITEMS, 'c');
    expect(rows.map((row) => row.id)).toEqual(['c', 'd', 'a', 'b']);
    expect(rows.map((row) => row.item?.name)).toEqual([undefined, undefined, 'a', 'b']);
  });
});

describe('createModelChoice', () => {
  it('never unticks when a filter changes, and adds up what each one selects', () => {
    const { choice } = make();
    choice.setFilter({ search: 'acme b' });
    expect(shownIds(choice)).toEqual(['b']);
    choice.setMany(choice.shown(), true);
    choice.setFilter({ search: '', features: ['tools'] });
    expect(shownIds(choice)).toEqual(['a', 'b']);
    choice.setFilter({ features: [], isNew: true });
    choice.setMany(choice.shown(), true);
    choice.setFilter({ isNew: false, selected: true });
    expect(shownIds(choice)).toEqual(['d', 'a', 'b']);
    expect([choice.added(), choice.removed(), choice.selectedCount()]).toEqual([2, 0, 3]);
    expect(choice.body()).toEqual(['d', 'a', 'b']);
  });

  it('undoes one action at a time, and drops them all', () => {
    const { rows, choice } = make();
    const a = rows.find((row) => row.id === 'a')!;
    choice.toggle(a);
    choice.deactivateAll();
    expect(choice.body()).toEqual([]);
    choice.activateAll();
    expect(choice.body()).toBeNull();
    choice.undo();
    choice.undo();
    expect(choice.removed()).toBe(1);
    choice.discard();
    expect(choice.dirty()).toBe(false);
    expect(choice.canUndo()).toBe(false);
  });

  it('goes back to the first choice, or to every model without one', () => {
    const { choice } = make();
    choice.reset();
    expect(choice.body()).toEqual(['b']);
    const every = make({ initial: null }).choice;
    every.reset();
    expect(every.body()).toBeNull();
  });

  it('tells every model from the same models one by one', () => {
    const { rows, choice } = make({ all: true });
    expect(choice.dirty()).toBe(false);
    choice.setMany(rows, true);
    expect([choice.added(), choice.removed(), choice.dirty()]).toEqual([0, 0, true]);
    choice.settled();
    expect(choice.dirty()).toBe(false);
    expect(choice.body()).toHaveLength(4);
  });
});
