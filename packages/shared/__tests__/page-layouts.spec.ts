import {
  PAGE_LAYOUT_DEFINITIONS,
  applyPageLayoutAction,
  isPageBlockSpan,
  isPageLayoutId,
  matchPageBlockRef,
  normalizePageLayout,
  pageBlockLabel,
  parsePageLayout,
  resolvePageLayout,
  type PageLayoutDefinition,
  type SavedPageLayout,
} from '../src/page-layouts';

const PAGE: PageLayoutDefinition = {
  blocks: [
    { id: 'a', label: 'Alpha', span: 12, minSpan: 4 },
    { id: 'b', label: 'Beta', span: 6, minSpan: 3 },
    { id: 'c', label: 'Gamma', span: 6, minSpan: 6 },
  ],
};
const ids = (blocks: { id: string }[]) => blocks.map((block) => block.id);
const saved = (blocks: [string, number][], hidden: string[] = []): SavedPageLayout => ({
  blocks: blocks.map(([id, span]) => ({ id, span })),
  hidden,
});

describe('page layouts', () => {
  it('knows the pages that have a layout', () => {
    expect(isPageLayoutId('overview')).toBe(true);
    expect(isPageLayoutId('key_overview')).toBe(true);
    expect(isPageLayoutId('model_overview')).toBe(true);
    expect(isPageLayoutId('keys')).toBe(false);
    expect(ids(resolvePageLayout(PAGE_LAYOUT_DEFINITIONS.model_overview, null).blocks)).toEqual([
      'stats',
      'chart',
      'keys',
    ]);
    expect(ids(resolvePageLayout(PAGE_LAYOUT_DEFINITIONS.key_overview, null).blocks)).toEqual([
      'stats',
      'chart',
      'recent_requests',
      'model_usage',
    ]);
    expect(ids(resolvePageLayout(PAGE_LAYOUT_DEFINITIONS.overview, null).blocks)).toEqual([
      'stats',
      'chart',
      'recent_requests',
      'model_usage',
      'providers',
      'keys',
    ]);
  });

  it('names a block, and reads an unknown id as itself', () => {
    expect(pageBlockLabel(PAGE, 'b')).toBe('Beta');
    expect(pageBlockLabel(PAGE, 'zz')).toBe('zz');
  });

  it('accepts a width from the narrowest of the block to the full page', () => {
    expect(isPageBlockSpan(PAGE, 'b', 3)).toBe(true);
    expect(isPageBlockSpan(PAGE, 'b', 12)).toBe(true);
    expect(isPageBlockSpan(PAGE, 'b', 2)).toBe(false);
    expect(isPageBlockSpan(PAGE, 'b', 13)).toBe(false);
    expect(isPageBlockSpan(PAGE, 'b', 4.5)).toBe(false);
    expect(isPageBlockSpan(PAGE, 'b', '6')).toBe(false);
    expect(isPageBlockSpan(PAGE, 'zz', 6)).toBe(false);
  });

  describe('resolvePageLayout', () => {
    it('shows every block at its default width on a page nobody arranged', () => {
      expect(resolvePageLayout(PAGE, null)).toEqual({
        blocks: [
          { id: 'a', span: 12 },
          { id: 'b', span: 6 },
          { id: 'c', span: 6 },
        ],
        hidden: [],
      });
    });

    it('keeps the saved order and widths, and a hidden block keeps its place', () => {
      const layout = saved(
        [
          ['c', 8],
          ['a', 4],
          ['b', 3],
        ],
        ['a'],
      );
      expect(resolvePageLayout(PAGE, layout)).toEqual({
        blocks: [
          { id: 'c', span: 8 },
          { id: 'b', span: 3 },
        ],
        hidden: [{ id: 'a', span: 4 }],
      });
    });

    it('drops what the page no longer has and repairs the rest', () => {
      const layout = saved(
        [
          ['gone', 6],
          ['c', 2],
          ['c', 8],
        ],
        ['gone', 'c', 'c'],
      );
      // "c" is listed once at its default width; "a" and "b" take their default places.
      expect(normalizePageLayout(PAGE, layout)).toEqual({
        blocks: [
          { id: 'a', span: 12 },
          { id: 'b', span: 6 },
          { id: 'c', span: 6 },
        ],
        hidden: ['c'],
      });
    });

    it('puts a block the page gained after the one that precedes it by default', () => {
      expect(
        ids(
          normalizePageLayout(
            PAGE,
            saved([
              ['c', 6],
              ['a', 12],
            ]),
          ).blocks,
        ),
      ).toEqual(['c', 'a', 'b']);
    });
  });

  it('finds a block by its id or by its name, whatever the case', () => {
    expect(matchPageBlockRef(PAGE, ' b ')).toEqual(['b']);
    expect(matchPageBlockRef(PAGE, 'gamma')).toEqual(['c']);
    expect(matchPageBlockRef(PAGE, 'nope')).toEqual([]);
  });

  describe('parsePageLayout', () => {
    it('takes a whole layout', () => {
      expect(
        parsePageLayout(PAGE, {
          blocks: [
            { id: 'c', span: 12 },
            { id: 'a', span: 4 },
          ],
          hidden: ['a'],
        }),
      ).toEqual({
        saved: {
          blocks: [
            { id: 'c', span: 12 },
            { id: 'a', span: 4 },
            { id: 'b', span: 6 },
          ],
          hidden: ['a'],
        },
      });
      expect(parsePageLayout(PAGE, { blocks: [] })).toEqual({
        saved: normalizePageLayout(PAGE, null),
      });
    });

    it.each([
      [null, 'A layout is'],
      [[], 'A layout is'],
      [{ blocks: 'a' }, 'A layout is'],
      [{ blocks: ['a'] }, 'Every block of a layout'],
      [{ blocks: [{ id: 1, span: 6 }] }, 'Every block of a layout'],
      [{ blocks: [{ id: 'zz', span: 6 }] }, 'There is no block "zz"'],
      [
        {
          blocks: [
            { id: 'a', span: 6 },
            { id: 'a', span: 6 },
          ],
        },
        'listed twice',
      ],
      [{ blocks: [{ id: 'c', span: 5 }] }, 'The "Gamma" block is 6 to 12 columns wide.'],
      [{ blocks: [], hidden: 'a' }, 'a list of ids'],
      [{ blocks: [], hidden: ['zz'] }, 'There is no block "zz"'],
      [{ blocks: [], hidden: [3] }, 'There is no block "3"'],
    ])('refuses %j', (input, message) => {
      expect(parsePageLayout(PAGE, input).error).toContain(message);
    });
  });

  describe('applyPageLayoutAction', () => {
    const apply = (
      action: Parameters<typeof applyPageLayoutAction>[2],
      from = null as SavedPageLayout | null,
    ) => {
      const result = applyPageLayoutAction(PAGE, from, action);
      if (result.error !== undefined) throw new Error(result.error);
      return result;
    };

    it('hides and shows a block, and says when nothing changed', () => {
      const hidden = apply({ action: 'hide', block: 'b' });
      expect(hidden.changed).toBe(true);
      expect(hidden.saved.hidden).toEqual(['b']);
      expect(apply({ action: 'hide', block: 'b' }, hidden.saved).changed).toBe(false);
      const shown = apply({ action: 'show', block: 'b' }, hidden.saved);
      expect(shown.saved.hidden).toEqual([]);
      expect(ids(shown.saved.blocks)).toEqual(['a', 'b', 'c']);
    });

    it('resizes a block within what it can take', () => {
      const result = apply({ action: 'resize', block: 'b', span: 4 });
      expect(result.saved.blocks[1]).toEqual({ id: 'b', span: 4 });
      expect(apply({ action: 'resize', block: 'b', span: 4 }, result.saved).changed).toBe(false);
      expect(applyPageLayoutAction(PAGE, null, { action: 'resize', block: 'b', span: 2 })).toEqual({
        error: 'The "Beta" block is 3 to 12 columns wide.',
      });
    });

    it('moves a block before or after another one, or to one end', () => {
      expect(ids(apply({ action: 'move', block: 'c', before: 'a' }).saved.blocks)).toEqual([
        'c',
        'a',
        'b',
      ]);
      expect(ids(apply({ action: 'move', block: 'a', after: 'b' }).saved.blocks)).toEqual([
        'b',
        'a',
        'c',
      ]);
      expect(ids(apply({ action: 'move', block: 'a', position: 'last' }).saved.blocks)).toEqual([
        'b',
        'c',
        'a',
      ]);
      expect(ids(apply({ action: 'move', block: 'c', position: 'first' }).saved.blocks)).toEqual([
        'c',
        'a',
        'b',
      ]);
      expect(apply({ action: 'move', block: 'a', before: 'a' }).changed).toBe(false);
    });

    it('refuses an unknown block and a move it cannot read', () => {
      const error = (action: Parameters<typeof applyPageLayoutAction>[2]) =>
        applyPageLayoutAction(PAGE, null, action).error;
      expect(error({ action: 'hide', block: 'zz' })).toBe('There is no block "zz" on this page.');
      expect(error({ action: 'move', block: 'a', before: 'zz' })).toBe(
        'There is no block "zz" on this page.',
      );
      expect(error({ action: 'move', block: 'a' })).toContain('exactly one of');
      expect(error({ action: 'move', block: 'a', before: 'b', position: 'last' })).toContain(
        'exactly one of',
      );
    });
  });
});
