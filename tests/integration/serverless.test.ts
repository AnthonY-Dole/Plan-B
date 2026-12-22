import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { getRequestListener } from '@hono/node-server';
import { describe, expect, it } from 'vitest';
import { setupApp } from '../helpers/setup.js';

// Reproduit le point d'entrée serverless Vercel (api/index.ts) : listener Node de @hono/node-server.
describe('adaptateur serverless (getRequestListener)', () => {
  it('sert REST et MCP via un listener Node, comme sur Vercel', async () => {
    const { app } = setupApp();
    const server = createServer(getRequestListener(app.fetch));
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const { port } = server.address() as AddressInfo;
    const base = `http://127.0.0.1:${port}`;
    try {
      const health = await fetch(`${base}/health`);
      expect(health.status).toBe(200);
      expect(await health.json()).toMatchObject({ statut: 'ok', service: 'planb' });

      const rest = await fetch(`${base}/api/lignes/RER%20A/etat`);
      expect(rest.status).toBe(200);
      expect(await rest.json()).toMatchObject({ etat: 'information' });

      const mcp = await fetch(`${base}/mcp`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          accept: 'application/json, text/event-stream',
        },
        body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list', params: {} }),
      });
      expect(mcp.status).toBe(200);
      const mcpBody = (await mcp.json()) as { result: { tools: unknown[] } };
      expect(mcpBody.result.tools).toHaveLength(11);

      const missing = await fetch(`${base}/api/inexistant`);
      expect(missing.status).toBe(404);
    } finally {
      await new Promise<void>((resolve, reject) =>
        server.close((error) => (error ? reject(error) : resolve())),
      );
    }
  });
});
