import { mapInBatches } from '../clients/batches';
import { ignoredCategories, isIgnored, numberSetting } from '../clients/client-settings';
import { cutText, splitText } from '../clients/text-chunks';

describe('ignoreCategories setting', () => {
  it('reads comma-separated names, trimmed and without case', () => {
    expect([...ignoredCategories(' Privacy , s6,, HATE ,')]).toEqual(['privacy', 's6', 'hate']);
    expect(ignoredCategories(undefined).size).toBe(0);
    expect(ignoredCategories('').size).toBe(0);
  });

  it('ignores a category under any of its names', () => {
    const ignored = ignoredCategories('specialized advice, S7');
    expect(isIgnored(ignored, 'S6', 'Specialized Advice')).toBe(true);
    expect(isIgnored(ignored, ' s7 ', 'Privacy')).toBe(true);
    expect(isIgnored(ignored, 'S1', 'Violent Crimes')).toBe(false);
    expect(isIgnored(new Set(), 'S1')).toBe(false);
  });
});

describe('numberSetting', () => {
  it('reads a number of the range, and falls back when the setting is empty', () => {
    expect(numberSetting('4', 2, 0, 7)).toBe(4);
    expect(numberSetting(' 0 ', 2, 0, 7)).toBe(0);
    expect(numberSetting('7', 2, 0, 7)).toBe(7);
    expect(numberSetting(undefined, 2, 0, 7)).toBe(2);
    expect(numberSetting('  ', 0.5, 0, 1)).toBe(0.5);
  });

  it.each(['high', '-1', '8', 'NaN', 'Infinity', '2,5'])('refuses %p', (setting) => {
    expect(numberSetting(setting, 2, 0, 7)).toBeNull();
  });
});

describe('text chunks', () => {
  it('splits a text in parts of a size, in order', () => {
    expect(splitText('abcdefg', 3)).toEqual(['abc', 'def', 'g']);
    expect(splitText('abc', 3)).toEqual(['abc']);
    expect(splitText('', 3)).toEqual([]);
  });

  it('never cuts an emoji in two', () => {
    expect(splitText('ab😀cd', 3)).toEqual(['ab', '😀c', 'd']);
    expect(cutText('ab😀cd', 3)).toBe('ab');
    expect(cutText('ab😀', 4)).toBe('ab😀');
  });

  it('still moves on when a part is too small for an emoji', () => {
    expect(splitText('😀', 1).join('')).toBe('😀');
  });

  it('keeps the start of a text', () => {
    expect(cutText('abcdef', 4)).toBe('abcd');
    expect(cutText('ab', 4)).toBe('ab');
    expect(cutText('ab', 0)).toBe('');
  });
});

describe('mapInBatches', () => {
  it('runs a few items at a time and answers in the order of the items', async () => {
    let running = 0;
    let most = 0;
    const run = async (item: number) => {
      most = Math.max(most, ++running);
      await new Promise((resolve) => setTimeout(resolve, item % 2));
      running -= 1;
      return item * 2;
    };
    expect(await mapInBatches([1, 2, 3, 4, 5, 6, 7], 3, run)).toEqual([2, 4, 6, 8, 10, 12, 14]);
    expect(most).toBe(3);
    expect(await mapInBatches([], 3, run)).toEqual([]);
  });

  it('stops at the first batch that fails', async () => {
    const run = jest.fn(async (item: number) => {
      if (item === 2) throw new Error('no');
      return item;
    });
    await expect(mapInBatches([1, 2, 3, 4], 2, run)).rejects.toThrow('no');
    expect(run).toHaveBeenCalledTimes(2);
  });
});
