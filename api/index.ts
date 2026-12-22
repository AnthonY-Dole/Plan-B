import type { ServerResponse } from 'node:http';
import { getRequestListener } from '@hono/node-server';
import { createApp } from '../src/app.js';
import { loadConfig } from '../src/config.js';

// Point d'entrée serverless Vercel : toutes les routes sont réécrites vers /api (voir vercel.json).
// getRequestListener fait le pont entre IncomingMessage/ServerResponse de Node et le handler fetch de Hono.
const listener = (() => {
  try {
    const { app } = createApp({ config: loadConfig() });
    return getRequestListener(app.fetch);
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Invalid configuration';
    return async (_req: unknown, res: ServerResponse) => {
      res.statusCode = 500;
      res.setHeader('content-type', 'application/json');
      res.end(JSON.stringify({ error: { code: 'CONFIG_ERROR', message } }));
    };
  }
})();

export default listener;
