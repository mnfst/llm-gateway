import { EventEmitter, once } from 'node:events';
import { createServer, type IncomingMessage, type Server as HttpServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { McpServer, createMcpHandler } from '@modelcontextprotocol/server';
import { z } from 'zod';

export const UPSTREAM_TOKEN = 'upstream-secret-token-123';

export interface McpUpstream {
  url: string;
  /** Headers of every request received, oldest first. */
  received: IncomingMessage['headers'][];
  /** Tools the next connections see, on top of the fixed ones. */
  extraTools: string[];
  /** Resolves once the next call to `slow` runs. */
  slowStarted: () => Promise<void>;
  close: () => Promise<void>;
}

/** A real MCP server on a free port. With `token`, it refuses any other bearer. */
export async function startMcpUpstream(token?: string): Promise<McpUpstream> {
  const slow = new EventEmitter();
  const upstream = {
    received: [] as IncomingMessage['headers'][],
    extraTools: [] as string[],
    slowStarted: async () => void (await once(slow, 'start')),
  };
  const handler = createMcpHandler(() => buildServer(upstream.extraTools, slow), {
    responseMode: 'json',
  });

  const http: HttpServer = createServer((req, res) => {
    void (async () => {
      upstream.received.push(req.headers);
      if (token && req.headers.authorization !== `Bearer ${token}`) {
        res.writeHead(401).end(`bad credentials: ${req.headers.authorization}`);
        return;
      }
      const chunks: Buffer[] = [];
      for await (const chunk of req) chunks.push(chunk as Buffer);
      const answer = await handler.fetch(
        new Request(`http://localhost${req.url}`, {
          method: req.method,
          headers: req.headers as Record<string, string>,
          body: chunks.length > 0 ? Buffer.concat(chunks) : undefined,
        }),
      );
      res.writeHead(answer.status, Object.fromEntries(answer.headers));
      res.end(Buffer.from(await answer.arrayBuffer()));
    })();
  });
  await new Promise<void>((resolve) => http.listen(0, '127.0.0.1', resolve));
  const { port } = http.address() as AddressInfo;
  return Object.assign(upstream, {
    url: `http://127.0.0.1:${port}/mcp`,
    close: () =>
      new Promise<void>((resolve) => {
        http.close(() => resolve());
        http.closeAllConnections();
      }),
  });
}

function buildServer(extraTools: string[], slow: EventEmitter): McpServer {
  const server = new McpServer({ name: 'upstream', version: '1.0.0' });
  server.registerTool(
    'add',
    {
      title: 'Add',
      description: 'Adds two numbers',
      inputSchema: z.object({ a: z.number(), b: z.number() }),
      outputSchema: z.object({ sum: z.number() }),
      annotations: { readOnlyHint: true },
    },
    async ({ a, b }) => ({
      content: [{ type: 'text', text: String(a + b) }],
      structuredContent: { sum: a + b },
    }),
  );
  server.registerTool('fail', { description: 'Always fails' }, async () => ({
    content: [{ type: 'text', text: 'the tool says no' }],
    isError: true,
  }));
  server.registerTool('slow', { description: 'Answers after a while' }, async () => {
    slow.emit('start');
    await new Promise((resolve) => setTimeout(resolve, 1500));
    return { content: [{ type: 'text', text: 'late' }] };
  });
  for (const name of extraTools) {
    server.registerTool(name, {}, async () => ({ content: [{ type: 'text', text: name }] }));
  }
  return server;
}
