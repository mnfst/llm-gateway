import {
  isMcpServerSlug,
  isMcpToolName,
  mcpExposedToolName,
  mcpServerSlug,
  splitMcpToolName,
} from '../src/mcp-gateway';

describe('mcp gateway names', () => {
  it.each([
    ['GitHub', 'github'],
    ['My  Linear_server!', 'my-linear-server'],
    ['Éditeur', 'editeur'],
    ['日本', 'server'],
    ['--', 'server'],
    [`${'a'.repeat(31)} b`, 'a'.repeat(31)],
  ])('derives a valid slug from %s', (name, slug) => {
    expect(mcpServerSlug(name)).toBe(slug);
    expect(isMcpServerSlug(slug)).toBe(true);
  });

  it.each(['', 'A', 'a_b', 'a b', 'a'.repeat(33)])('refuses the slug "%s"', (slug) => {
    expect(isMcpServerSlug(slug)).toBe(false);
  });

  it('splits an exposed name on its first underscore', () => {
    expect(splitMcpToolName(mcpExposedToolName('my-server', 'create_issue'))).toEqual({
      slug: 'my-server',
      tool: 'create_issue',
    });
    expect(splitMcpToolName('s__private')).toEqual({ slug: 's', tool: '_private' });
  });

  it.each(['noseparator', '_tool', 'slug_'])('has nothing to split in "%s"', (name) => {
    expect(splitMcpToolName(name)).toBeNull();
  });

  it('knows the tool names MCP allows', () => {
    expect(isMcpToolName('a_b.c-D9')).toBe(true);
    expect(isMcpToolName('a b')).toBe(false);
    expect(isMcpToolName('a'.repeat(129))).toBe(false);
  });
});
