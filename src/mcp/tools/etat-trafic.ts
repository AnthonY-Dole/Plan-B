import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { Logger } from '../../lib/logger.js';
import { etatTraficInput } from '../../schemas/transport.js';
import type { TransportService } from '../../services/transport.service.js';
import { runTool } from './result.js';

export function registerEtatTraficTool(
  server: McpServer,
  service: TransportService,
  logger?: Logger,
): void {
  server.registerTool(
    'etat_trafic',
    {
      title: 'État du trafic en Île-de-France',
      description:
        "Retourne les perturbations et travaux en cours ou planifiés sur le réseau d'Île-de-France (données Info Trafic PRIM). " +
        'Sans paramètre : résumé des perturbations métro et RER. ' +
        'Paramètres optionnels : ligne (ex. "M1", "RER A", "T3a", "Transilien N" ou "line:IDFM:C01743") pour cibler une ligne précise ; mode (metro | rer | transilien | tram | bus | tous) pour cibler un mode. Si ligne est fourni, mode est ignoré. ' +
        'Retourne filtres, resume (nombre de perturbations bloquantes, perturbées, informations) et perturbations (id, titre, message, gravite : bloquee | perturbee | information, lignes concernées, periodes, derniereMaj). ' +
        'Les perturbations incluent les travaux planifiés, pas seulement l’instant présent. Exemple : {"mode": "rer"}.',
      inputSchema: etatTraficInput,
    },
    runTool((args) => service.etatTrafic(args), logger, 'etat_trafic'),
  );
}
