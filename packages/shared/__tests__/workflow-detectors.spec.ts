import {
  type FindSensitiveOptions,
  createSensitiveFinder,
  findSensitiveSpans,
  isValidIban,
  passesLuhn,
  replaceSpans,
  WORKFLOW_DETECTORS,
  WORKFLOW_DETECTOR_DEFS,
} from '../src/workflow-detectors';

const all: FindSensitiveOptions = { detectors: WORKFLOW_DETECTORS };
const found = (text: string, options: FindSensitiveOptions = all) =>
  findSensitiveSpans(text, options).map((span) => `${span.tag}:${span.value}`);

describe('workflow detectors', () => {
  it('describes every detector', () => {
    for (const id of WORKFLOW_DETECTORS) expect(WORKFLOW_DETECTOR_DEFS[id].id).toBe(id);
  });

  it('finds emails', () => {
    expect(found('Write to jane.doe+billing@acme.co.uk today.')).toEqual([
      'EMAIL:jane.doe+billing@acme.co.uk',
    ]);
  });

  it('finds card numbers that pass the Luhn check only', () => {
    expect(found('card 4111 1111 1111 1111 ok')).toEqual(['CARD:4111 1111 1111 1111']);
    expect(found('card 4111-1111-1111-1111')).toEqual(['CARD:4111-1111-1111-1111']);
    expect(found('order 4111 1111 1111 1112')).toEqual([]);
  });

  it('keeps the card when an expiry date follows it', () => {
    expect(found('4111 1111 1111 1111 12/27')).toEqual(['CARD:4111 1111 1111 1111']);
  });

  it('finds IBANs that pass the checksum, spaced or not', () => {
    expect(found('IBAN FR76 3000 6000 0112 3456 7890 189.')).toEqual([
      'IBAN:FR76 3000 6000 0112 3456 7890 189',
    ]);
    expect(found('pay DE89370400440532013000 now')).toEqual(['IBAN:DE89370400440532013000']);
    expect(found('ref FR76 3000 6000 0112 3456 7890 188')).toEqual([]);
  });

  it('keeps the IBAN when a four-letter word follows it', () => {
    expect(found('BE68 5390 0754 7034 then')).toEqual(['IBAN:BE68 5390 0754 7034']);
  });

  it('finds phone numbers written like phone numbers', () => {
    expect(found('call +33 6 12 34 56 78')).toEqual(['PHONE:+33 6 12 34 56 78']);
    expect(found('call 0612345678')).toEqual(['PHONE:0612345678']);
    expect(found('call (415) 555-2671')).toEqual(['PHONE:(415) 555-2671']);
    expect(found('call 415-555-2671')).toEqual(['PHONE:415-555-2671']);
  });

  it('leaves timestamps, dates, ids and plain numbers alone', () => {
    expect(found('at 1735689600 the job ran', { detectors: ['phone'] })).toEqual([]);
    expect(found('on 2026-12-28 10:30:00', { detectors: ['phone'] })).toEqual([]);
    expect(found('12-28-2026 10:30', { detectors: ['phone'] })).toEqual([]);
    expect(found('1000 2000 3000', { detectors: ['phone'] })).toEqual([]);
    expect(found('192.168.10.100', { detectors: ['phone'] })).toEqual([]);
    expect(found('1234567', { detectors: ['phone'] })).toEqual([]);
  });

  it('finds US Social Security numbers and IP addresses', () => {
    expect(found('SSN 078-05-1120')).toEqual(['SSN:078-05-1120']);
    expect(found('SSN 000-05-1120', { detectors: ['ssn'] })).toEqual([]);
    expect(found('from 203.0.113.42:443')).toEqual(['IP:203.0.113.42']);
    expect(found('v1.2.3.4.5', { detectors: ['ip_address'] })).toEqual([]);
  });

  it('finds API keys, tokens and private keys', () => {
    const key = `sk-${'a1B2'.repeat(8)}`;
    expect(found(`key=${key}`)).toEqual([`SECRET:${key}`]);
    expect(found('ghp_abcdefghijklmnopqrstuvwxyz0123456789')).toEqual([
      'SECRET:ghp_abcdefghijklmnopqrstuvwxyz0123456789',
    ]);
    expect(found('AKIAIOSFODNN7EXAMPLE')).toEqual(['SECRET:AKIAIOSFODNN7EXAMPLE']);
    const pem = '-----BEGIN RSA PRIVATE KEY-----\nabc\n-----END RSA PRIVATE KEY-----';
    expect(found(`x ${pem} y`)).toEqual([`SECRET:${pem}`]);
  });

  it('only runs the detectors that are switched on', () => {
    expect(found('jane@acme.com 4111 1111 1111 1111', { detectors: ['email'] })).toEqual([
      'EMAIL:jane@acme.com',
    ]);
    expect(found('', all)).toEqual([]);
  });

  it('finds a listed name inside text written without spaces', () => {
    const options: FindSensitiveOptions = {
      detectors: [],
      known: [
        { tag: 'NAME' as const, value: '田中太郎' },
        { tag: 'NAME' as const, value: 'Ana' },
      ],
    };
    expect(found('昨日田中太郎さんとAnaに会いました。Anaconda', options)).toEqual([
      'NAME:田中太郎',
      'NAME:Ana',
    ]);
  });

  it('finds listed names as whole words, whatever the case', () => {
    const options: FindSensitiveOptions = {
      detectors: [],
      known: [
        { tag: 'NAME' as const, value: 'Ana' },
        { tag: 'NAME' as const, value: 'Ana Souza' },
        { tag: 'NAME' as const, value: 'x' },
      ],
    };
    expect(found('ANA SOUZA met Ana, not Anaconda.', options)).toEqual([
      'NAME:ANA SOUZA',
      'NAME:Ana',
    ]);
  });

  it('gives an overlap to the detector with priority', () => {
    // The digits of an IBAN also look like a phone number.
    expect(found('DE89 3704 0044 0532 0130 00')).toEqual(['IBAN:DE89 3704 0044 0532 0130 00']);
  });

  it('builds a finder once and reuses it', () => {
    const find = createSensitiveFinder({ detectors: ['email'] });
    expect(find('a@b.co').length).toBe(1);
    expect(find('c@d.io and e@f.io').length).toBe(2);
  });

  it('replaces spans in place', () => {
    const text = 'a@b.co and c@d.io';
    const spans = findSensitiveSpans(text, all);
    expect(replaceSpans(text, spans, (span) => `<${span.tag}>`)).toBe('<EMAIL> and <EMAIL>');
    expect(replaceSpans(text, [], () => '')).toBe(text);
  });

  it('checks Luhn and IBAN lengths', () => {
    expect(passesLuhn('4111')).toBe(false);
    expect(isValidIban('FR76')).toBe(false);
    expect(isValidIban('GB82 WEST 1234 5698 7654 32')).toBe(true);
  });
});
