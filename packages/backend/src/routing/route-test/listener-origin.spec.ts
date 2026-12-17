import { listenerOrigin } from './listener-origin';

describe('listenerOrigin', () => {
  it('reaches an unset or IPv4 wildcard bind address on loopback', () => {
    expect(listenerOrigin(3001, undefined)).toBe('http://127.0.0.1:3001');
    expect(listenerOrigin(3001, '')).toBe('http://127.0.0.1:3001');
    expect(listenerOrigin(8080, '0.0.0.0')).toBe('http://127.0.0.1:8080');
  });

  it('reaches the IPv6 wildcard on loopback too', () => {
    expect(listenerOrigin(8080, '::')).toBe('http://127.0.0.1:8080');
  });

  it('uses a specific IPv4 address or host name as bound', () => {
    expect(listenerOrigin(31277, '127.0.0.1')).toBe('http://127.0.0.1:31277');
    expect(listenerOrigin(3001, '10.0.0.5')).toBe('http://10.0.0.5:3001');
    expect(listenerOrigin(3001, 'localhost')).toBe('http://localhost:3001');
  });

  it('brackets a specific IPv6 address', () => {
    expect(listenerOrigin(3001, '::1')).toBe('http://[::1]:3001');
    expect(listenerOrigin(3001, 'fd00::5')).toBe('http://[fd00::5]:3001');
  });

  it('answers null for a scoped IPv6 address, which no URL can carry', () => {
    expect(listenerOrigin(3001, 'fe80::1%eth0')).toBeNull();
  });
});
