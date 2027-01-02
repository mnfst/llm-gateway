import { createRoot } from 'solid-js';
import { describe, expect, it } from 'vitest';
import { createMcpServerForm } from '../../src/services/mcp-server-form';
import { mcpServer } from '../helpers/mcp-servers';

const form = (server?: ReturnType<typeof mcpServer>) =>
  createRoot(() => createMcpServerForm(server));

describe('createMcpServerForm', () => {
  it('asks for a name, a URL and the credentials of the chosen kind', () => {
    const f = form();
    expect(f.canSubmit()).toBe(false);
    f.setName(' My Server ');
    f.setUrl(' https://x.example.com ');
    expect(f.canSubmit()).toBe(true);
    expect(f.prefix()).toBe('my-server');
    expect(f.body()).toEqual({
      name: 'My Server',
      url: 'https://x.example.com',
      auth_type: 'none',
    });
    f.setAuthType('bearer');
    expect(f.canSubmit()).toBe(false);
    f.setToken(' abc ');
    f.setSlug('mine');
    expect(f.body()).toMatchObject({ auth_type: 'bearer', token: 'abc', slug: 'mine' });
  });

  it('collects headers, without the empty rows', () => {
    const f = form();
    f.setName('a');
    f.setUrl('b');
    f.setAuthType('headers');
    expect(f.canSubmit()).toBe(false);
    f.setHeader(0, { name: ' X-Key ' });
    expect(f.canSubmit()).toBe(false);
    f.setHeader(0, { value: ' v ' });
    f.addHeader();
    f.addHeader();
    f.setHeader(1, { name: 'X-Two', value: 'w' });
    expect(f.canSubmit()).toBe(true);
    expect(f.body().headers).toEqual({ 'X-Key': 'v', 'X-Two': 'w' });
    f.removeHeader(0);
    expect(f.headers).toHaveLength(2);
    expect(f.body().headers).toEqual({ 'X-Two': 'w' });
  });

  it('goes back to the prefix of the name when an existing server loses its own', () => {
    const f = form(mcpServer({ slug: 'custom' }));
    f.setSlug(' ');
    expect(f.body(true).slug).toBe('demo');
    expect(f.body()).not.toHaveProperty('slug');
  });

  it('keeps the stored credentials until new ones are typed or the kind changes', () => {
    const f = form(mcpServer());
    expect(f.keepsCredentials()).toBe(true);
    expect(f.canSubmit()).toBe(true);
    expect(f.body()).not.toHaveProperty('token');
    f.setToken('new');
    expect(f.keepsCredentials()).toBe(false);
    expect(f.body().token).toBe('new');
    f.setAuthType('headers');
    expect(f.keepsCredentials()).toBe(false);
  });
});
