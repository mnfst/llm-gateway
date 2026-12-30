import { encrypt } from '../../common/utils/crypto.util';
import { validatePublicUrl } from '../../common/utils/url-validation';
import type { GuardrailConnection } from '../../entities/guardrail-connection.entity';
import { GuardrailCheckError } from '../guardrail-check.types';
import type { KnownConnection } from '../guardrail-connection-access';
import {
  BREAKER_FAILURES,
  BREAKER_OPEN_MS,
  type GuardrailConnectionStore,
} from '../guardrail-connection-store';
import { connectionRow, movableClock, reasonOf, storeOver } from './guardrail-test-helpers';

jest.mock('../../common/utils/url-validation', () => ({ validatePublicUrl: jest.fn() }));

const SECRET = 's'.repeat(32);
const MINUTE = 60_000;
const validateUrl = validatePublicUrl as jest.Mock;
const known = (overrides: Partial<GuardrailConnection> = {}) =>
  connectionRow(overrides) as KnownConnection;
const presidio = (overrides: Partial<GuardrailConnection> = {}) =>
  known({ provider: 'presidio', settings: { baseUrl: 'http://presidio.test' }, ...overrides });

describe('GuardrailConnectionStore', () => {
  const env = { ...process.env };

  function setup(found: GuardrailConnection | null = connectionRow()) {
    const connections = { findOne: jest.fn().mockResolvedValue(found) };
    return { connections, ...storeOver(connections), clock: movableClock() };
  }

  beforeEach(() => {
    process.env.MANIFEST_ENCRYPTION_KEY = SECRET;
    validateUrl.mockReset().mockResolvedValue(undefined);
  });
  afterEach(() => {
    process.env = { ...env };
    jest.restoreAllMocks();
  });

  describe('load', () => {
    it('asks the database for a connection of the tenant once a minute', async () => {
      const { store, connections, clock } = setup();
      const row = await store.load('t1', 'g1');
      expect(row.id).toBe('g1');
      expect(await store.load('t1', 'g1')).toBe(row);
      expect(connections.findOne).toHaveBeenCalledTimes(1);
      expect(connections.findOne).toHaveBeenCalledWith({ where: { id: 'g1', tenant_id: 't1' } });
      clock.advance(MINUTE + 1);
      await store.load('t1', 'g1');
      expect(connections.findOne).toHaveBeenCalledTimes(2);
    });

    it('never answers a tenant with the connection another tenant loaded', async () => {
      const { store, connections } = setup();
      await store.load('t1', 'g1');
      connections.findOne.mockResolvedValue(null);
      expect(await reasonOf(store.load('t2', 'g1'))).toBe('not_found');
      expect(connections.findOne).toHaveBeenLastCalledWith({
        where: { id: 'g1', tenant_id: 't2' },
      });
    });

    it('reads it again after a write to the connections of the tenant, and only of that tenant', async () => {
      const { store, connections, written } = setup();
      await store.load('t1', 'g1');
      written('t2');
      await store.load('t1', 'g1');
      expect(connections.findOne).toHaveBeenCalledTimes(1);

      connections.findOne.mockResolvedValue(connectionRow({ name: 'Renamed' }));
      written('t1');
      expect((await store.load('t1', 'g1')).name).toBe('Renamed');
      expect(connections.findOne).toHaveBeenCalledTimes(2);
    });

    it('never answers a row a write replaced, even once thousands of tenants were written', async () => {
      const { store, connections, written } = setup(connectionRow({ name: 'Before' }));
      await store.load('t1', 'g1');
      connections.findOne.mockResolvedValue(connectionRow({ name: 'After' }));
      written('t1');
      expect((await store.load('t1', 'g1')).name).toBe('After');
      // The version numbers start again from 0, the one the first row was kept under.
      for (let tenant = 0; tenant < 5_000; tenant++) written(`tenant-${tenant}`);
      expect((await store.load('t1', 'g1')).name).toBe('After');
      expect(connections.findOne).toHaveBeenCalledTimes(3);

      await store.load('t1', 'g1');
      expect(connections.findOne).toHaveBeenCalledTimes(3);
      written('t1');
      await store.load('t1', 'g1');
      expect(connections.findOne).toHaveBeenCalledTimes(4);
    });

    it.each([
      ['a connection that is not there', null],
      ['a service that left the catalogue', connectionRow({ provider: 'gone' })],
    ])('reports %s as not found, and looks again the next time', async (_label, found) => {
      const { store, connections } = setup(found);
      expect(await reasonOf(store.load('t1', 'g1'))).toBe('not_found');
      expect(await reasonOf(store.load('t1', 'g1'))).toBe('not_found');
      expect(connections.findOne).toHaveBeenCalledTimes(2);
    });

    it('does not keep a row that was read while a write landed', async () => {
      const { store, connections, written } = setup();
      let answer!: (row: GuardrailConnection) => void;
      connections.findOne.mockReturnValueOnce(
        new Promise<GuardrailConnection>((resolve) => {
          answer = resolve;
        }),
      );
      const reading = store.load('t1', 'g1');
      written('t1');
      answer(connectionRow({ name: 'before the write' }));
      expect((await reading).name).toBe('before the write');

      connections.findOne.mockResolvedValue(connectionRow({ name: 'after the write' }));
      expect((await store.load('t1', 'g1')).name).toBe('after the write');
    });
  });

  describe('accessOf', () => {
    it('decrypts the key and checks the address once a minute', async () => {
      const row = known({
        provider: 'llama_guard',
        settings: { baseUrl: 'https://guard.test/v1', model: 'm' },
        api_key_encrypted: encrypt('gsk-secret', SECRET),
      });
      const { store, clock } = setup();
      const access = await store.accessOf(row);
      expect(access).toEqual({ settings: row.settings, apiKey: 'gsk-secret' });
      expect(await store.accessOf(row)).toBe(access);
      expect(validateUrl).toHaveBeenCalledTimes(1);
      expect(validateUrl).toHaveBeenCalledWith('https://guard.test/v1', expect.any(Object));
      clock.advance(MINUTE + 1);
      await store.accessOf(row);
      expect(validateUrl).toHaveBeenCalledTimes(2);
    });

    it('reads them again once the connection is saved, or a write reaches the tenant', async () => {
      const { store, written } = setup();
      await store.accessOf(presidio());
      await store.accessOf(presidio({ updated_at: '2026-12-29T08:00:00.000Z' }));
      expect(validateUrl).toHaveBeenCalledTimes(2);
      written('t1');
      await store.accessOf(presidio());
      expect(validateUrl).toHaveBeenCalledTimes(3);
    });

    it('checks the address again when the version numbers start again from 0', async () => {
      const { store, written } = setup();
      await store.accessOf(presidio());
      written('t1');
      await store.accessOf(presidio());
      expect(validateUrl).toHaveBeenCalledTimes(2);
      for (let tenant = 0; tenant < 5_000; tenant++) written(`tenant-${tenant}`);
      await store.accessOf(presidio());
      expect(validateUrl).toHaveBeenCalledTimes(3);
    });

    it('does not keep a refusal: the address is checked again at the next call', async () => {
      const { store } = setup();
      validateUrl.mockRejectedValueOnce(new Error('private network'));
      expect(await reasonOf(store.accessOf(presidio()))).toBe('invalid_settings');
      expect(await store.accessOf(presidio())).toEqual({
        settings: { baseUrl: 'http://presidio.test' },
        apiKey: null,
      });
    });

    it('stamps a connection with the time it was saved, text or date alike', () => {
      const { store } = setup();
      const saved = '2026-12-28T10:00:00.000Z';
      const asText = store.stamp(known({ updated_at: saved }));
      expect(store.stamp(known({ updated_at: new Date(saved) as never }))).toBe(asText);
      expect(store.stamp(known({ updated_at: '2026-12-28T10:00:00.001Z' }))).not.toBe(asText);
    });
  });

  describe('breaker', () => {
    const away = new GuardrailCheckError('http_503');
    const fail = (store: GuardrailConnectionStore, times: number, error: unknown = away) => {
      for (let count = 0; count < times; count++) store.failed('g1', error);
    };
    const isOpen = (store: GuardrailConnectionStore, id = 'g1'): boolean => {
      try {
        store.assertAvailable(id);
        return false;
      } catch (error) {
        return (error as GuardrailCheckError).reason === 'circuit_open';
      }
    };

    it('leaves a connection alone for 30 seconds after 3 failures in a row', () => {
      const { store, clock } = setup();
      fail(store, BREAKER_FAILURES - 1);
      expect(isOpen(store)).toBe(false);
      fail(store, 1);
      expect(isOpen(store)).toBe(true);
      expect(isOpen(store, 'g2')).toBe(false);
      clock.advance(BREAKER_OPEN_MS - 1);
      expect(isOpen(store)).toBe(true);
      clock.advance(1);
      expect(isOpen(store)).toBe(false);
    });

    it('leaves it alone again at the next failure, and starts over once it answers', () => {
      const { store, clock } = setup();
      fail(store, BREAKER_FAILURES);
      clock.advance(BREAKER_OPEN_MS);
      fail(store, 1);
      expect(isOpen(store)).toBe(true);

      clock.advance(BREAKER_OPEN_MS);
      store.succeeded('g1');
      fail(store, BREAKER_FAILURES - 1);
      expect(isOpen(store)).toBe(false);
    });

    it('forgets failures that are minutes apart', () => {
      const { store, clock } = setup();
      fail(store, BREAKER_FAILURES - 1);
      clock.advance(10 * BREAKER_OPEN_MS + 1);
      fail(store, BREAKER_FAILURES - 1);
      expect(isOpen(store)).toBe(false);
    });

    it.each(['timeout', 'network', 'http_408', 'http_429', 'http_500'])(
      'counts a service that is away, slow or busy (%s)',
      (reason) => {
        const { store } = setup();
        fail(store, BREAKER_FAILURES, new GuardrailCheckError(reason));
        expect(isOpen(store)).toBe(true);
      },
    );

    it.each([
      ['a refused key', new GuardrailCheckError('http_401')],
      ['a refused text', new GuardrailCheckError('http_400')],
      ['an answer it cannot read', new GuardrailCheckError('unreadable')],
      ['a text too long', new GuardrailCheckError('too_long')],
      ['settings that cannot be used', new GuardrailCheckError('invalid_settings')],
      ['an unexpected error', new Error('boom')],
    ])('does not count %s', (_label, error) => {
      const { store } = setup();
      fail(store, BREAKER_FAILURES + 2, error);
      expect(isOpen(store)).toBe(false);
    });
  });

  it('remembers a clean verdict for 10 minutes, by its digest', () => {
    const { store, clock } = setup();
    expect(store.isKnownClean('digest-1')).toBe(false);
    store.rememberClean('digest-1');
    expect(store.isKnownClean('digest-1')).toBe(true);
    expect(store.isKnownClean('digest-2')).toBe(false);
    clock.advance(10 * MINUTE - 1);
    expect(store.isKnownClean('digest-1')).toBe(true);
    clock.advance(1);
    expect(store.isKnownClean('digest-1')).toBe(false);
  });
});
