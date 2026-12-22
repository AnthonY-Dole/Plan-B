import { Hono } from 'hono';
import { cors } from 'hono/cors';
import type { Config } from './config.js';
import {
  createTransportController,
  type TransportController,
} from './controllers/transport.controller.js';
import { AppError, toHttpError } from './lib/errors.js';
import { createLogger, type Logger } from './lib/logger.js';
import { PrimClient } from './prim/client.js';
import { createMcpHandler } from './routes/mcp.js';
import { createRestRoutes } from './routes/rest.js';
import { TransportService } from './services/transport.service.js';

export interface AppDependencies {
  config: Config;
  /** Remplaçable dans les tests (fetch factice). */
  fetch?: typeof fetch;
  logger?: Logger;
  now?: () => Date;
}

export interface PlanBApp {
  app: Hono;
  service: TransportService;
  controller: TransportController;
  logger: Logger;
}

export function createApp(deps: AppDependencies): PlanBApp {
  const { config } = deps;
  const logger = deps.logger ?? createLogger(config.logLevel);
  const now = deps.now ?? (() => new Date());

  const client = new PrimClient({
    apiKey: config.primApiKey,
    baseUrl: config.primBaseUrl,
    timeoutMs: config.primTimeoutMs,
    cacheTtlMs: config.cacheTtlMs,
    fetch: deps.fetch,
    logger,
    now: () => now().getTime(),
  });
  const service = new TransportService({
    client,
    now,
    logger,
    // Le référentiel ouvert des arrêts passe par le même fetch (remplaçable dans les tests).
    fetch: deps.fetch,
    favorites: {
      ...(config.homePlace ? { home: config.homePlace } : {}),
      ...(config.workPlace ? { work: config.workPlace } : {}),
    },
  });
  const controller = createTransportController(service);

  const app = new Hono();
  app.use('*', cors());

  app.use('*', async (c, next) => {
    const startedAt = performance.now();
    await next();
    logger.info('Requête HTTP', {
      method: c.req.method,
      path: c.req.path,
      status: c.res.status,
      durationMs: Math.round(performance.now() - startedAt),
    });
  });

  app.onError((error, c) => {
    const { status, body } = toHttpError(error);
    if (status >= 500) {
      logger.error('Erreur serveur', {
        method: c.req.method,
        path: c.req.path,
        code: body.error.code,
        message: body.error.message,
        ...(error instanceof AppError
          ? {}
          : { error: error instanceof Error ? error.message : 'unknown' }),
      });
    }
    return c.json(body, status as 400 | 404 | 500 | 502 | 503 | 504);
  });

  app.notFound((c) =>
    c.json(
      { error: { code: 'NOT_FOUND', message: `Route inconnue : ${c.req.method} ${c.req.path}` } },
      404,
    ),
  );

  app.route('/', createRestRoutes(controller));

  const mcpHandler = createMcpHandler(service, logger);
  app.all('/mcp', mcpHandler);
  app.all('/mcp/', mcpHandler);

  return { app, service, controller, logger };
}
