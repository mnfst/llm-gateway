import { CliError } from './errors';
import { parsePairs } from './pairs';

describe('parsePairs', () => {
  it('reads key=value pairs, the value being everything after the first "="', () => {
    expect(
      parsePairs(['model=llama-guard', 'baseUrl=https://x/v1?a=b', 'policy='], 'setting'),
    ).toEqual({ model: 'llama-guard', baseUrl: 'https://x/v1?a=b', policy: '' });
    expect(parsePairs([], 'setting')).toEqual({});
  });

  it('keeps a name of an object internal as a plain key', () => {
    const pairs = parsePairs(['__proto__=x'], 'metadata');
    expect(Object.keys(pairs)).toEqual(['__proto__']);
    expect(Object.getPrototypeOf(pairs)).toBe(Object.prototype);
  });

  it.each(['model', '=x', ''])('refuses %j and names the flag', (raw) => {
    expect(() => parsePairs([raw], 'setting')).toThrow(CliError);
    expect(() => parsePairs([raw], 'setting')).toThrow('--setting expects <key>=<value>');
  });
});
