import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { Logger } from '../../lib/logger.js';
import { horairesInput } from '../../schemas/transport.js';
import type { TransportService } from '../../services/transport.service.js';
import { runTool } from './result.js';

export function registerHorairesTool(
  server: McpServer,
  service: TransportService,
  logger?: Logger,
): void {
  server.registerTool(
    'horaires',
    {
      title: 'Horaires théoriques des prochains départs',
      description:
        "Retourne les horaires théoriques (grille horaire de référence, pas le temps réel) des prochains départs d'un arrêt ou d'une station, toutes lignes ou pour une ligne donnée. " +
        'Paramètres : station (obligatoire), ligne (optionnel, ex. "M1", "RER A"), date (optionnel : HH:mm pour la prochaine occurrence, YYYY-MM-DD, YYYY-MM-DDTHH:mm, ISO 8601 avec fuseau ou YYYYMMDDTHHMMSS ; défaut : maintenant ; heures locales de Paris sans fuseau), duree (durée de la plage en minutes, 15 à 360, défaut 120), limite (1 à 50, défaut 10). ' +
        'Retourne arret, ligne (si filtrée), debut, dureeMinutes et horaires triés (ligne, direction, heure, heureTheorique, tempsReel). ' +
        'Pour l’affluence réelle ou les retards, utiliser prochains_passages. Exemple : {"station": "Gare du Nord", "ligne": "RER B", "duree": 60, "limite": 5}.',
      inputSchema: horairesInput,
    },
    runTool((args) => service.horaires(args), logger, 'horaires'),
  );
}
