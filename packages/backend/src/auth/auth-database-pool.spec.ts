import { once } from 'node:events';
import { createServer, type AddressInfo, type Server, type Socket } from 'node:net';
import { Logger } from '@nestjs/common';
import type { Pool } from 'pg';
import { createAuthDatabasePool } from './auth-database-pool';

const PASSWORD = 'pool-spec-password';

/** One Postgres wire message: type byte, length, payload. */
function message(type: string, payload: Buffer): Buffer {
  const length = Buffer.alloc(4);
  length.writeInt32BE(payload.length + 4);
  return Buffer.concat([Buffer.from(type), length, payload]);
}

const AUTHENTICATION_OK = message('R', Buffer.alloc(4));
const READY_FOR_QUERY = message('Z', Buffer.from('I'));
const COMMAND_COMPLETE = message('C', Buffer.from('SELECT 0\0'));
const ADMIN_SHUTDOWN = message(
  'E',
  Buffer.from('SFATAL\0C57P01\0Mterminating connection due to administrator command\0\0'),
);

/**
 * Just enough of Postgres to accept a login and answer simple queries, so the
 * real driver sees the bytes a restarting server sends. `hang` is never
 * answered: that query is still running when the connection goes away.
 */
class FakePostgres {
  readonly sockets: Socket[] = [];
  private readonly server: Server = createServer((socket) => this.accept(socket));

  async start(): Promise<string> {
    this.server.listen(0, '127.0.0.1');
    await once(this.server, 'listening');
    const { port } = this.server.address() as AddressInfo;
    return `postgresql://user:${PASSWORD}@127.0.0.1:${port}/db`;
  }

  async stop(): Promise<void> {
    this.sockets.forEach((socket) => socket.destroy());
    this.server.close();
    await once(this.server, 'close');
  }

  private accept(socket: Socket): void {
    this.sockets.push(socket);
    socket.on('error', () => undefined);
    socket.once('data', () => {
      socket.write(Buffer.concat([AUTHENTICATION_OK, READY_FOR_QUERY]));
      socket.on('data', (data) => {
        if (data[0] !== 'Q'.charCodeAt(0) || data.includes('hang')) return;
        socket.write(Buffer.concat([COMMAND_COMPLETE, READY_FOR_QUERY]));
      });
    });
  }
}

describe('createAuthDatabasePool', () => {
  let postgres: FakePostgres;
  let pool: Pool;
  let warn: jest.SpyInstance;

  beforeEach(async () => {
    warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    postgres = new FakePostgres();
    pool = createAuthDatabasePool({ DATABASE_URL: await postgres.start() });
  });

  afterEach(async () => {
    await postgres.stop();
    await pool.end();
    warn.mockRestore();
  });

  async function waitForPoolToDropClient(): Promise<void> {
    while (pool.totalCount > 0) await new Promise((resolve) => setImmediate(resolve));
  }

  it('survives an administrator shutdown of an idle connection and reconnects', async () => {
    await pool.query('SELECT 1');

    postgres.sockets[0].end(ADMIN_SHUTDOWN);
    await waitForPoolToDropClient();

    expect(warn).toHaveBeenCalledTimes(1);
    expect(warn.mock.calls[0]).toEqual([
      'Lost an idle database connection: terminating connection due to administrator command ' +
        '(57P01). The next query opens a new one.',
    ]);
    await expect(pool.query('SELECT 1')).resolves.toBeDefined();
    expect(postgres.sockets).toHaveLength(2);
  });

  it('survives an idle connection dropped without a word', async () => {
    await pool.query('SELECT 1');

    postgres.sockets[0].end();
    await waitForPoolToDropClient();

    expect(warn.mock.calls).toEqual([
      [
        'Lost an idle database connection: Connection terminated unexpectedly. ' +
          'The next query opens a new one.',
      ],
    ]);
    expect(JSON.stringify(warn.mock.calls)).not.toContain(PASSWORD);
  });

  // Better Auth checks a client out for each query, as `pool.connect()` does here.
  it('rejects the running query, and nothing else, when its connection drops', async () => {
    const client = await pool.connect();
    const running = client.query('hang').finally(() => client.release());
    postgres.sockets[0].end();

    await expect(running).rejects.toThrow('Connection terminated unexpectedly');

    expect(pool.totalCount).toBe(0);
    await expect(pool.query('SELECT 1')).resolves.toBeDefined();
  });

  it('survives losing a connection held between two queries', async () => {
    const client = await pool.connect();
    await client.query('BEGIN');

    // Not `events.once()`: it adds an 'error' listener of its own.
    const ended = new Promise<void>((resolve) => client.once('end', resolve));
    postgres.sockets[0].end(ADMIN_SHUTDOWN);
    await ended;
    const commit = client.query('COMMIT').finally(() => client.release());

    await expect(commit).rejects.toThrow();
    expect(pool.totalCount).toBe(0);
  });

  it('still rejects when the database cannot be reached', async () => {
    const unreachable = createAuthDatabasePool({
      DATABASE_URL: `postgresql://user:${PASSWORD}@127.0.0.1:1/db`,
    });

    await expect(unreachable.query('SELECT 1')).rejects.toMatchObject({ code: 'ECONNREFUSED' });
    expect(warn).not.toHaveBeenCalled();
    await unreachable.end();
  });
});
