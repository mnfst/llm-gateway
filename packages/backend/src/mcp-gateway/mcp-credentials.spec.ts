import {
  credentialHeaders,
  decryptHeaders,
  encryptHeaders,
  scrubUpstreamText,
} from './mcp-credentials';

describe('mcp-credentials', () => {
  const previous = process.env['BETTER_AUTH_SECRET'];
  beforeAll(() => {
    process.env['BETTER_AUTH_SECRET'] = 'a-secret-of-more-than-32-characters!!';
  });
  afterAll(() => {
    if (previous === undefined) delete process.env['BETTER_AUTH_SECRET'];
    else process.env['BETTER_AUTH_SECRET'] = previous;
  });

  it('builds the headers of each way to sign in', () => {
    expect(credentialHeaders({ auth_type: 'none', token: 'ignored' })).toEqual({});
    expect(credentialHeaders({ auth_type: 'bearer', token: ' abc ' })).toEqual({
      Authorization: 'Bearer abc',
    });
    expect(
      credentialHeaders({ auth_type: 'headers', headers: { 'X-Key': ' v ', 'X-Org': 'o' } }),
    ).toEqual({ 'X-Key': 'v', 'X-Org': 'o' });
  });

  it.each([
    [{ auth_type: 'bearer' as const }, 'Enter the bearer token'],
    [{ auth_type: 'bearer' as const, token: 'a\nb' }, 'plain characters'],
    [{ auth_type: 'headers' as const }, 'at least one header'],
    [{ auth_type: 'headers' as const, headers: { 'bad name': 'v' } }, 'not a valid header name'],
    [{ auth_type: 'headers' as const, headers: { Host: 'v' } }, 'set by Manifest'],
    [{ auth_type: 'headers' as const, headers: { 'Mcp-Session-Id': 'v' } }, 'set by Manifest'],
    [{ auth_type: 'headers' as const, headers: { 'X-A': 'v', 'x-a': 'v' } }, 'appears twice'],
    [{ auth_type: 'headers' as const, headers: { 'X-A': 3 } }, 'plain characters'],
    [
      {
        auth_type: 'headers' as const,
        headers: Object.fromEntries(Array.from({ length: 21 }, (_, i) => [`X-${i}`, 'v'])),
      },
      'at most 20 headers',
    ],
  ])('refuses %j', (input, message) => {
    expect(() => credentialHeaders(input)).toThrow(message);
  });

  it('never quotes a refused value', () => {
    expect(() => credentialHeaders({ auth_type: 'bearer', token: 'se\ncret' })).toThrow(
      expect.objectContaining({ message: expect.not.stringContaining('cret') }),
    );
  });

  it('encrypts and reads back', () => {
    const headers = { Authorization: 'Bearer abc' };
    const stored = encryptHeaders(headers);
    expect(stored).not.toContain('Authorization');
    expect(decryptHeaders(stored)).toEqual(headers);
    expect(encryptHeaders({})).toBeNull();
    expect(decryptHeaders(null)).toEqual({});
  });

  it('removes the credentials sent from a text, whole or without the scheme', () => {
    const headers = { Authorization: 'Basic plainpass', 'X-K': 'odd value', 'X-S': 'abc' };
    expect(scrubUpstreamText('bad plainpass and\n  odd value, abc, abcd', headers)).toBe(
      'bad [REDACTED] and [REDACTED], [REDACTED], abcd',
    );
    expect(scrubUpstreamText('No route "/mcp?key=s3cret&team=a" here', {})).toBe(
      'No route "/mcp?key=[REDACTED]&team=[REDACTED]" here',
    );
    expect(scrubUpstreamText('x'.repeat(400), {})).toHaveLength(301);
  });
});
