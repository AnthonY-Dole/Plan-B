import { serve } from '@hono/node-server';
import { createApp } from './app.js';
import { loadConfig, type Config } from './config.js';
import { createLogger } from './lib/logger.js';

try {
  // Charge .env s'il existe ; les variables déjà définies dans l'environnement restent prioritaires.
  process.loadEnvFile();
} catch {
  // Pas de fichier .env : on utilise uniquement les variables d'environnement.
}

let config: Config;
try {
  config = loadConfig();
} catch (error) {
  console.error(error instanceof Error ? error.message : error);
  console.error('Copiez .env.example vers .env et renseignez PRIM_API_KEY.');
  process.exit(1);
}

const logger = createLogger(config.logLevel);
const { app } = createApp({ config, logger });

serve({ fetch: app.fetch, port: config.port }, (info) => {
  logger.info('PlanB démarré', {
    port: info.port,
    rest: `http://localhost:${info.port}/api`,
    mcp: `http://localhost:${info.port}/mcp`,
    health: `http://localhost:${info.port}/health`,
  });
});
