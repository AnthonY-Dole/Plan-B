import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { Logger } from '../lib/logger.js';
import type { TransportService } from '../services/transport.service.js';
import { registerEtatLigneTool } from './tools/etat-ligne.js';
import { registerEtatTraficTool } from './tools/etat-trafic.js';
import { registerHorairesTool } from './tools/horaires.js';
import { registerItineraireTool } from './tools/itineraire.js';
import { registerProchainsPassagesTool } from './tools/prochains-passages.js';
import { registerRechercherLieuTool } from './tools/rechercher-lieu.js';

export const SERVER_NAME = 'planb';
export const SERVER_VERSION = '0.1.0';

/** Crée un serveur MCP PlanB avec les 6 outils branchés sur le service transport. */
export function createMcpServer(service: TransportService, logger?: Logger): McpServer {
  const server = new McpServer({ name: SERVER_NAME, version: SERVER_VERSION });

  registerRechercherLieuTool(server, service, logger);
  registerEtatTraficTool(server, service, logger);
  registerEtatLigneTool(server, service, logger);
  registerProchainsPassagesTool(server, service, logger);
  registerHorairesTool(server, service, logger);
  registerItineraireTool(server, service, logger);

  return server;
}
