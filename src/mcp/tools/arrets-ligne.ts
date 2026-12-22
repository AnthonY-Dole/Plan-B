import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { Logger } from '../../lib/logger.js';
import { arretsLigneInput } from '../../schemas/transport.js';
import type { TransportService } from '../../services/transport.service.js';
import { runTool } from './result.js';

export function registerArretsLigneTool(
  server: McpServer,
  service: TransportService,
  logger?: Logger,
): void {
  server.registerTool(
    'arrets_ligne',
    {
      title: 'Arrêts desservis par une ligne',
      description:
        'Liste les arrêts et stations desservis par une ligne de transport (métro, RER, train, tram, bus), avec leurs identifiants et coordonnées. ' +
        'Paramètre : ligne (obligatoire, ex. "M1", "RER A", "Bus 38", "T3a" ou "line:IDFM:C01371"). ' +
        'Retourne ligne (id, nom, code, mode) et arrets triés par nom (id, nom, coordonnees). ' +
        'Utile pour savoir quelles stations dessert une ligne ou préparer un itinéraire. Exemple : {"ligne": "RER A"}.',
      inputSchema: arretsLigneInput,
    },
    runTool((args) => service.arretsLigne(args), logger, 'arrets_ligne'),
  );
}
