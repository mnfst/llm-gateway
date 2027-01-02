import { serverRow } from '../../test/mcp-fixtures';
import { offeredTools, toServerDetail, toServerSummary } from './mcp-server-view';

describe('mcp-server-view', () => {
  it('shows the tools agents get, the skipped ones with the reason, and no credentials', () => {
    const detail = toServerDetail(serverRow());
    expect(detail.tools).toEqual([
      { name: 'plain', exposed_name: 'demo_plain', title: null, description: null },
      {
        name: 'titled',
        exposed_name: 'demo_titled',
        title: 'Titled',
        description: 'What it does',
      },
      { name: 'annotated', exposed_name: 'demo_annotated', title: 'Annotated', description: null },
    ]);
    expect(detail.skipped_tools).toEqual([
      { name: 'bad name', reason: expect.stringContaining('with the server prefix') },
      { name: 'odd', reason: 'Not a tool.' },
    ]);
    expect(detail).toMatchObject({ has_credentials: true, tool_count: 3, skipped_tool_count: 2 });
    expect(JSON.stringify(detail)).not.toContain('cipher');
  });

  it('leaves out a tool with no name, which no agent could call', () => {
    const detail = toServerDetail(serverRow({ tools: [{ name: '' }], invalid_tools: [] }));
    expect(detail).toMatchObject({ tools: [], skipped_tools: [{ name: '' }] });
  });

  it('works for a server never read', () => {
    const row = serverRow({ tools: null, tools_read_at: null, credentials_encrypted: null });
    expect(offeredTools(row)).toEqual([]);
    const summary = toServerSummary(row);
    expect(summary).toMatchObject({ tools_read_at: null, has_credentials: false, tool_count: 0 });
    expect(summary).not.toHaveProperty('tools');
  });
});
