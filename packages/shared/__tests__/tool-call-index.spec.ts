import { createToolCallIndexResolver } from '../src/tool-call-index';

describe('createToolCallIndexResolver', () => {
  const resolve = (deltas: Parameters<ReturnType<typeof createToolCallIndexResolver>>[0][]) =>
    deltas.map(createToolCallIndexResolver());
  const named = (name: string) => ({ name });

  it('uses the index the provider sent', () => {
    expect(resolve([{ index: 2, id: 'call_c' }, { index: 0, id: 'call_a' }, { index: 2 }])).toEqual(
      [2, 0, 2],
    );
  });

  it('starts the next call when an index-less delta brings a new id', () => {
    expect(resolve([{ id: 'call_a' }, { id: 'call_b' }])).toEqual([0, 1]);
  });

  it('continues the latest call when an index-less delta has no id or the same id', () => {
    expect(resolve([{ id: 'call_a' }, {}, { id: '' }, { id: 'call_a' }])).toEqual([0, 0, 0, 0]);
  });

  it('continues the latest call when that call has no id yet', () => {
    expect(resolve([{ function: named('get') }, { id: 'call_a' }])).toEqual([0, 0]);
  });

  it('starts another call when a reused index brings a new id and a name', () => {
    expect(
      resolve([
        { index: 0, id: 'call_a', function: named('weather') },
        { index: 0, id: 'call_b', function: named('time') },
        { index: 0, function: {} },
        { index: 0, id: 'call_c', function: named('date') },
      ]),
    ).toEqual([0, 1, 1, 2]);
  });

  it('does not split a call whose later fragments carry a new id but no name', () => {
    expect(
      resolve([
        { index: 0, id: 'call_a', function: named('weather') },
        { index: 0, id: 'chunk_2', function: {} },
      ]),
    ).toEqual([0, 0]);
  });

  it('gives a later index its own key after a reused one took its place', () => {
    expect(
      resolve([
        { index: 0, id: 'call_a', function: named('weather') },
        { index: 0, id: 'call_b', function: named('time') },
        { index: 1, id: 'call_c', function: named('date') },
        { index: 1 },
      ]),
    ).toEqual([0, 1, 2, 2]);
  });

  it('gives a later indexed call its own key when an index-less call already took that key', () => {
    expect(
      resolve([
        { id: 'call_a', function: named('weather') },
        { index: 0, id: 'call_b', function: {} },
        { index: 0, function: named('time') },
      ]),
    ).toEqual([0, 1, 1]);
  });

  it('gives a later indexed call its own key when an initially id-less index-less call took that key', () => {
    expect(
      resolve([
        { function: named('weather') },
        { id: 'call_a' },
        { index: 0, id: 'call_b', function: {} },
      ]),
    ).toEqual([0, 0, 1]);
  });

  it('avoids cascading collisions when displaced indexes shift into subsequent keys', () => {
    expect(
      resolve([
        { index: 0, id: 'call_a', function: named('weather') },
        { index: 0, id: 'call_b', function: named('time') },
        { index: 1, id: 'call_c', function: named('date') },
        { index: 2, id: 'call_d', function: {} },
      ]),
    ).toEqual([0, 1, 2, 3]);
  });

  it('keeps the established call id until a repeated-index delta also carries a name', () => {
    expect(
      resolve([
        { index: 0, id: 'call_a', function: named('weather') },
        { index: 0, id: 'call_b', function: {} },
        { index: 0, id: 'call_b', function: named('time') },
      ]),
    ).toEqual([0, 0, 1]);
  });
});
