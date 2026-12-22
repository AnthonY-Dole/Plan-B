import { createApp } from '../../src/app.js';
import type { Config } from '../../src/config.js';
import { silentLogger } from '../../src/lib/logger.js';
import { PrimClient } from '../../src/prim/client.js';
import { TransportService } from '../../src/services/transport.service.js';
import { createFakePrim, type PrimHandler } from './fake-prim.js';
import { NOW, standardHandlers } from './fixtures.js';

export const testConfig: Config = {
  primApiKey: 'cle-de-test',
  port: 3000,
  primBaseUrl: 'https://prim.iledefrance-mobilites.fr/marketplace',
  primTimeoutMs: 2000,
  cacheTtlMs: 30000,
  logLevel: 'error',
};

export interface SetupOptions {
  config?: Partial<Config>;
  now?: Date;
}

export function setupService(
  overrides: Record<string, PrimHandler> = {},
  options: SetupOptions = {},
) {
  const fake = createFakePrim(standardHandlers(overrides));
  const config = { ...testConfig, ...options.config };
  const now = options.now ?? NOW;
  const client = new PrimClient({
    apiKey: config.primApiKey,
    baseUrl: config.primBaseUrl,
    timeoutMs: config.primTimeoutMs,
    cacheTtlMs: config.cacheTtlMs,
    fetch: fake.fetch,
    logger: silentLogger,
    now: () => now.getTime(),
  });
  const service = new TransportService({
    client,
    now: () => now,
    logger: silentLogger,
    fetch: fake.fetch,
    favorites: {
      ...(config.homePlace ? { home: config.homePlace } : {}),
      ...(config.workPlace ? { work: config.workPlace } : {}),
    },
  });
  return { service, client, fake, config, now };
}

export function setupApp(overrides: Record<string, PrimHandler> = {}, options: SetupOptions = {}) {
  const fake = createFakePrim(standardHandlers(overrides));
  const config = { ...testConfig, ...options.config };
  const now = options.now ?? NOW;
  const { app, service } = createApp({
    config,
    fetch: fake.fetch,
    logger: silentLogger,
    now: () => now,
  });
  return { app, service, fake, config, now };
}
