import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { Logger } from '../../lib/logger.js';
import { etatLigneInput } from '../../schemas/transport.js';
import type { TransportService } from '../../services/transport.service.js';
import { runTool } from './result.js';

export function registerEtatLigneTool(
  server: McpServer,
  service: TransportService,
  logger?: Logger,
): void {
  server.registerTool(
    'etat_ligne',
    {
      title: 'État détaillé d’une ligne',
      description:
        'Donne l’état consolidé d’une ligne précise (métro, RER, train, tram, bus) et la liste de ses perturbations. ' +
        'Paramètre : ligne (obligatoire, ex. "M1", "RER A", "T3a", "Transilien N" ou identifiant "line:IDFM:C01743"). ' +
        'Retourne ligne (id, nom, code, mode), etat (normale | information | perturbee | bloquee), resume (compteurs) et perturbations détaillées. ' +
        'Utile pour répondre à « comment circule le RER B ? » ; pour une vue multi-lignes, utiliser etat_trafic. Exemple : {"ligne": "RER A"}.',
      inputSchema: etatLigneInput,
    },
    runTool((args) => service.etatLigne(args), logger, 'etat_ligne'),
  );
}
