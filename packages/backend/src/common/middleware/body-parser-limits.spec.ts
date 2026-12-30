import express, { Request, Response } from 'express';
import { EventEmitter } from 'events';
import { brotliCompressSync, deflateSync, gzipSync, zstdCompressSync } from 'zlib';
import type { Duplex } from 'stream';
import request from 'supertest';
import {
  API_BODY_LIMIT,
  PROXY_BODY_LIMIT,
  PROXY_BODY_LIMIT_BYTES,
  PROXY_INFLATED_LIMIT_BYTES,
  bodyParserErrorHandler,
  createProxyBodyBudgetMiddleware,
} from './body-parser-limits';

function createParserTestApp(budget = createProxyBodyBudgetMiddleware()) {
  const app = express();
  app.use('/v1', budget);
  app.use('/v1', express.json({ limit: PROXY_BODY_LIMIT }));
  app.use(express.json({ limit: API_BODY_LIMIT }));
  app.use(bodyParserErrorHandler);
  app.post('/v1/chat/completions', (req: Request, res: Response) => {
    res.json({ contentLength: String(req.body.messages[0].content).length });
  });
  app.post('/api/v1/test', (req: Request, res: Response) => {
    res.json({ contentLength: String(req.body.messages[0].content).length });
  });
  return app;
}

function createMockResponse() {
  const res = new EventEmitter() as express.Response & EventEmitter;
  res.status = jest.fn(() => res) as unknown as express.Response['status'];
  res.json = jest.fn(() => res) as unknown as express.Response['json'];
  res.setHeader = jest.fn(() => res) as unknown as express.Response['setHeader'];
  return res;
}

function createMockRequest(contentLength: number) {
  const req = new EventEmitter() as express.Request & EventEmitter;
  req.method = 'POST';
  req.headers = { 'content-length': String(contentLength) };
  req.pause = jest.fn(() => req);
  req.pipe = jest.fn((destination) => destination);
  req.destroy = jest.fn(() => req);
  return req;
}

describe('body parser limits', () => {
  it('allows OpenAI-compatible proxy bodies above the regular Manifest API limit', async () => {
    const content = 'x'.repeat(1024 * 1024 + 1);
    const payload = { messages: [{ role: 'user', content }] };

    await request(createParserTestApp()).post('/v1/chat/completions').send(payload).expect(200);
    const apiRes = await request(createParserTestApp())
      .post('/api/v1/test')
      .send(payload)
      .expect(413);

    expect(apiRes.body).toEqual({
      message: 'Request body is too large',
      error: 'Payload Too Large',
      statusCode: 413,
    });
  });

  it('returns JSON 400s for malformed proxy JSON', async () => {
    const res = await request(createParserTestApp())
      .post('/v1/chat/completions')
      .set('Content-Type', 'application/json')
      .send('{"messages":')
      .expect(400);

    expect(res.body).toEqual({
      message: 'Invalid JSON request body',
      error: 'Bad Request',
      statusCode: 400,
    });
  });

  describe('proxy body budget', () => {
    const chunkOf = (length: number) => ({ length }) as Buffer;

    it('does not count bytes that have not arrived', () => {
      const middleware = createProxyBodyBudgetMiddleware();
      const next = jest.fn();

      middleware(createMockRequest(PROXY_BODY_LIMIT_BYTES), createMockResponse(), next);
      middleware(createMockRequest(1), createMockResponse(), next);

      expect(next).toHaveBeenCalledTimes(2);
    });

    it('refuses a declared length that no longer fits next to the received bytes', () => {
      const middleware = createProxyBodyBudgetMiddleware();
      const firstReq = createMockRequest(PROXY_BODY_LIMIT_BYTES);
      const firstRes = createMockResponse();
      const secondRes = createMockResponse();
      const secondNext = jest.fn();

      middleware(firstReq, firstRes, jest.fn());
      firstReq.emit('data', chunkOf(PROXY_BODY_LIMIT_BYTES));
      middleware(createMockRequest(1), secondRes, secondNext);

      expect(firstRes.status).not.toHaveBeenCalled();
      expect(secondNext).not.toHaveBeenCalled();
      expect(secondRes.status).toHaveBeenCalledWith(429);
      expect(secondRes.json).toHaveBeenCalledWith({
        message: 'Too many large proxy requests in flight',
        error: 'Too Many Requests',
        statusCode: 429,
      });
    });

    it.each(['finish', 'close'])('gives the received bytes back once on %s', (event) => {
      const middleware = createProxyBodyBudgetMiddleware();
      const firstReq = createMockRequest(PROXY_BODY_LIMIT_BYTES);
      const firstRes = createMockResponse();
      middleware(firstReq, firstRes, jest.fn());
      firstReq.emit('data', chunkOf(PROXY_BODY_LIMIT_BYTES));

      firstRes.emit(event);
      firstRes.emit('close');
      firstReq.emit('data', chunkOf(1));

      const nextReq = createMockRequest(PROXY_BODY_LIMIT_BYTES);
      const next = jest.fn();
      middleware(nextReq, createMockResponse(), next);
      expect(next).toHaveBeenCalledTimes(1);

      nextReq.emit('data', chunkOf(PROXY_BODY_LIMIT_BYTES));
      const overRes = createMockResponse();
      middleware(createMockRequest(1), overRes, jest.fn());
      expect(overRes.status).toHaveBeenCalledWith(429);
    });

    it('stops the request whose bytes go over the budget', () => {
      const middleware = createProxyBodyBudgetMiddleware();
      const firstReq = createMockRequest(PROXY_BODY_LIMIT_BYTES);
      const secondReq = createMockRequest(PROXY_BODY_LIMIT_BYTES);
      const firstRes = createMockResponse();
      const secondRes = createMockResponse();
      middleware(firstReq, firstRes, jest.fn());
      middleware(secondReq, secondRes, jest.fn());

      firstReq.emit('data', chunkOf(PROXY_BODY_LIMIT_BYTES - 1));
      secondReq.emit('data', chunkOf(2));

      expect(secondReq.pause).toHaveBeenCalledTimes(1);
      expect(secondRes.setHeader).toHaveBeenCalledWith('Connection', 'close');
      expect(secondRes.status).toHaveBeenCalledWith(429);
      expect(firstRes.status).not.toHaveBeenCalled();
    });

    it('drops the connection when the response has already started', () => {
      const middleware = createProxyBodyBudgetMiddleware();
      const req = createMockRequest(1);
      const res = createMockResponse();
      middleware(req, res, jest.fn());
      res.headersSent = true;

      req.emit('data', chunkOf(PROXY_BODY_LIMIT_BYTES + 1));

      expect(req.destroy).toHaveBeenCalledTimes(1);
      expect(res.status).not.toHaveBeenCalled();
    });

    it('lets a body through when its last bytes are already here', () => {
      const middleware = createProxyBodyBudgetMiddleware();
      const req = createMockRequest(1);
      const res = createMockResponse();
      middleware(req, res, jest.fn());
      req.complete = true;

      req.emit('data', chunkOf(PROXY_BODY_LIMIT_BYTES + 1));

      expect(req.pause).not.toHaveBeenCalled();
      expect(res.status).not.toHaveBeenCalled();
    });

    describe('compressed bodies', () => {
      const inflate = (req: express.Request) =>
        req.pipe(
          Object.assign(new EventEmitter(), { destroy: jest.fn() }) as unknown as Duplex,
        ) as unknown as Duplex & { destroy: jest.Mock };
      const encodings: Array<[string, (body: Buffer) => Buffer]> = [
        ['gzip', gzipSync],
        ['deflate', deflateSync],
        ['br', brotliCompressSync],
        ['zstd', zstdCompressSync],
      ];
      const postCompressed = async (
        app: express.Express,
        [encoding, compress]: [string, (body: Buffer) => Buffer],
        content: string,
      ) => {
        const body = compress(Buffer.from(JSON.stringify({ messages: [{ content }] })));
        const test = request(app)
          .post('/v1/chat/completions')
          .set('Content-Type', 'application/json')
          .set('Content-Encoding', encoding)
          .set('Content-Length', String(body.length));
        test.write(body);
        return test;
      };

      it.each(encodings)('still accepts a few MB of %s', async (...encoding) => {
        const content = 'message '.repeat(400_000);
        const res = await postCompressed(createParserTestApp(), encoding, content);

        expect(res.status).toBe(200);
        expect(res.body).toEqual({ contentLength: content.length });
      });

      it.each(encodings)('counts the inflated size of %s', async (...encoding) => {
        const middleware = createProxyBodyBudgetMiddleware();
        const other = createMockRequest(0);
        middleware(other, createMockResponse(), jest.fn());
        other.emit('data', chunkOf(PROXY_BODY_LIMIT_BYTES - 50_000));

        const res = await postCompressed(
          createParserTestApp(middleware),
          encoding,
          'x'.repeat(200_000),
        );

        expect(res.status).toBe(429);
      });

      it('refuses a body that inflates past the share of compressed bodies', () => {
        const middleware = createProxyBodyBudgetMiddleware();
        const req = createMockRequest(1000);
        const res = createMockResponse();
        middleware(req, res, jest.fn());
        const inflater = inflate(req);
        req.complete = true;

        inflater.emit('data', chunkOf(PROXY_INFLATED_LIMIT_BYTES));
        expect(res.status).not.toHaveBeenCalled();
        inflater.emit('data', chunkOf(1));

        expect(inflater.destroy).toHaveBeenCalledTimes(1);
        expect(res.status).toHaveBeenCalledWith(413);
      });

      it('keeps the other half of the budget for uncompressed bodies', () => {
        const middleware = createProxyBodyBudgetMiddleware();
        const [first, second, plain] = [1000, 1000, PROXY_BODY_LIMIT_BYTES / 2].map(
          createMockRequest,
        );
        const [firstRes, secondRes, plainRes] = [0, 1, 2].map(createMockResponse);
        middleware(first, firstRes, jest.fn());
        middleware(second, secondRes, jest.fn());
        inflate(first).emit('data', chunkOf(PROXY_INFLATED_LIMIT_BYTES));
        inflate(second).emit('data', chunkOf(1));
        secondRes.emit('finish');
        const next = jest.fn();
        middleware(plain, plainRes, next);
        plain.emit('data', chunkOf(PROXY_BODY_LIMIT_BYTES / 2));

        expect(firstRes.status).not.toHaveBeenCalled();
        expect(secondRes.status).toHaveBeenCalledWith(429);
        expect(next).toHaveBeenCalledTimes(1);
        expect(plainRes.status).not.toHaveBeenCalled();
      });

      it('gives the inflated bytes back when the response ends', () => {
        const middleware = createProxyBodyBudgetMiddleware();
        for (let i = 0; i < 3; i += 1) {
          const req = createMockRequest(1000);
          const res = createMockResponse();
          middleware(req, res, jest.fn());
          inflate(req).emit('data', chunkOf(PROXY_INFLATED_LIMIT_BYTES));
          expect(res.status).not.toHaveBeenCalled();
          res.emit('finish');
        }
      });
    });

    it('counts the body of a chunked GET', () => {
      const middleware = createProxyBodyBudgetMiddleware();
      const req = createMockRequest(0);
      req.method = 'GET';
      req.headers = { 'transfer-encoding': 'chunked' };
      const res = createMockResponse();
      const next = jest.fn();
      middleware(req, res, next);
      expect(next).toHaveBeenCalledTimes(1);

      req.emit('data', chunkOf(PROXY_BODY_LIMIT_BYTES + 1));

      expect(res.status).toHaveBeenCalledWith(429);
    });
  });

  it('skips body budgets for requests without proxy bodies', () => {
    const middleware = createProxyBodyBudgetMiddleware();
    const next = jest.fn();

    middleware({ method: 'GET', headers: {} } as express.Request, createMockResponse(), next);

    expect(next).toHaveBeenCalledTimes(1);
  });

  it('allows proxy request bodies without Content-Length when they are not chunked', () => {
    const middleware = createProxyBodyBudgetMiddleware();
    const next = jest.fn();

    middleware({ method: 'POST', headers: {} } as express.Request, createMockResponse(), next);

    expect(next).toHaveBeenCalledTimes(1);
  });

  it('rejects chunked proxy request bodies without a Content-Length budget', () => {
    const middleware = createProxyBodyBudgetMiddleware();
    const res = createMockResponse();
    const next = jest.fn();

    middleware(
      {
        method: 'POST',
        headers: { 'transfer-encoding': 'chunked' },
      } as express.Request,
      res,
      next,
    );

    expect(next).not.toHaveBeenCalled();
    expect(res.status).toHaveBeenCalledWith(411);
    expect(res.json).toHaveBeenCalledWith({
      message: 'Content-Length is required for proxy request bodies',
      error: 'Length Required',
      statusCode: 411,
    });
  });

  it('rejects invalid proxy Content-Length headers', () => {
    const middleware = createProxyBodyBudgetMiddleware();
    const res = createMockResponse();
    const next = jest.fn();

    middleware(
      {
        method: 'POST',
        headers: { 'content-length': '-1' },
      } as express.Request,
      res,
      next,
    );

    expect(next).not.toHaveBeenCalled();
    expect(res.status).toHaveBeenCalledWith(400);
    expect(res.json).toHaveBeenCalledWith({
      message: 'Invalid Content-Length header',
      error: 'Bad Request',
      statusCode: 400,
    });
  });

  it('rejects proxy request bodies above the proxy limit before parsing', () => {
    const middleware = createProxyBodyBudgetMiddleware();
    const res = createMockResponse();
    const next = jest.fn();

    middleware(
      {
        method: 'POST',
        headers: { 'content-length': String(PROXY_BODY_LIMIT_BYTES + 1) },
      } as express.Request,
      res,
      next,
    );

    expect(next).not.toHaveBeenCalled();
    expect(res.status).toHaveBeenCalledWith(413);
    expect(res.json).toHaveBeenCalledWith({
      message: `Request body exceeds ${PROXY_BODY_LIMIT}`,
      error: 'Payload Too Large',
      statusCode: 413,
    });
  });

  it('passes through non-body-parser errors', () => {
    const res = createMockResponse();
    const next = jest.fn();
    const err = new Error('boom');

    bodyParserErrorHandler(err, {} as express.Request, res, next);

    expect(next).toHaveBeenCalledWith(err);
    expect(res.status).not.toHaveBeenCalled();
  });

  it('passes through unsupported body-parser errors', () => {
    const res = createMockResponse();
    const next = jest.fn();
    const err = Object.assign(new Error('unsupported parser error'), {
      type: 'entity.verify.failed',
    });

    bodyParserErrorHandler(err, {} as express.Request, res, next);

    expect(next).toHaveBeenCalledWith(err);
    expect(res.status).not.toHaveBeenCalled();
  });
});
