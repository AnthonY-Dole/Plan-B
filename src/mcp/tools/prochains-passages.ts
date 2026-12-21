import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { Logger } from '../../lib/logger.js';
import { prochainsPassagesInput } from '../../schemas/transport.js';
import type { TransportService } from '../../services/transport.service.js';
import { runTool } from './result.js';

export function registerProchainsPassagesTool(
  server: McpServer,
  service: TransportService,
  logger?: Logger,
): void {
  server.registerTool(
    'prochains_passages',
    {
      title: 'Prochains passages en temps réel',
      description:
        'Retourne les prochains passages en temps réel à une station ou un arrêt (API PRIM SIRI stop-monitoring, niveau arrêt/station). ' +
        'Paramètres : station (obligatoire, nom de la station ou de l’arrêt, ex. "Châtelet", "Gare du Nord"), ligne (optionnel, ex. "M1", "RER A"), direction (optionnel, filtre partiel sur la direction ou la destination, ex. "Nation"), limite (1 à 30, défaut 6). ' +
        'Retourne arret, ligne (si filtrée), passages triés par heure avec ligne, direction, destination, heureTheorique, heurePrevue, retardMinutes, statut (a_l_heure | retarde | en_avance | supprime | inconnu), statutSource, quai et dansMinutes. ' +
        'La couverture temps réel est partielle : une liste vide est normale et accompagnée d’un message ; dans ce cas proposer les horaires théoriques (outil horaires). Exemple : {"station": "Châtelet", "ligne": "M1", "limite": 4}.',
      inputSchema: prochainsPassagesInput,
    },
    runTool((args) => service.prochainsPassages(args), logger, 'prochains_passages'),
  );
}
