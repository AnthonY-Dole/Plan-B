import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { Logger } from '../../lib/logger.js';
import { derniersDepartsInput } from '../../schemas/transport.js';
import type { TransportService } from '../../services/transport.service.js';
import { runTool } from './result.js';

export function registerDerniersDepartsTool(
  server: McpServer,
  service: TransportService,
  logger?: Logger,
): void {
  server.registerTool(
    'derniers_departs',
    {
      title: 'Derniers départs de la soirée',
      description:
        "Retourne le dernier départ prévu pour chaque ligne et direction à un arrêt : idéal pour savoir jusqu'à quelle heure on peut rentrer (« dernier RER A pour La Défense », « dernier métro »). " +
        'Paramètres : station (obligatoire), ligne (optionnel, ex. "M1", "RER A"), direction (optionnel, filtre partiel), date (optionnel : début de la recherche ; par défaut ce soir 20:00 heure de Paris, ou maintenant s’il est plus tard ; YYYY-MM-DD = 20:00 ce jour-là), limite (1 à 50, défaut 15). ' +
        'La recherche couvre 8 heures à partir du début (jusqu’à la fin de service). Retourne arret, ligne (si filtrée), debut, fin et derniersDeparts triés du plus tard au plus tôt (ligne, direction, heure, heureTheorique, tempsReel). ' +
        'Exemple : {"station": "Châtelet", "ligne": "M1"}.',
      inputSchema: derniersDepartsInput,
    },
    runTool((args) => service.derniersDeparts(args), logger, 'derniers_departs'),
  );
}
