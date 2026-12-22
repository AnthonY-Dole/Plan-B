import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { Logger } from '../../lib/logger.js';
import { departsProchesInput } from '../../schemas/transport.js';
import type { TransportService } from '../../services/transport.service.js';
import { runTool } from './result.js';

export function registerDepartsProchesTool(
  server: McpServer,
  service: TransportService,
  logger?: Logger,
): void {
  server.registerTool(
    'departs_proches',
    {
      title: 'Prochains passages autour de moi',
      description:
        'Trouve les arrêts les plus proches d’une position GPS (3 arrêts dans le rayon demandé) et retourne leurs prochains passages en temps réel, tous modes confondus (métro, RER, train, tram, bus). ' +
        'Paramètres : lat (obligatoire, latitude WGS84), lon (obligatoire, longitude WGS84), rayon en mètres (50 à 1500, défaut 400), ligne (optionnel, ex. "M1", "RER A", "Bus 38"), limite (1 à 30 passages, défaut 8). ' +
        'Retourne point, rayonMetres, arrets (id, nom, distanceMetres), passages triés par heure avec le champ arret (nom + distance) et message si aucun passage temps réel. ' +
        'Exemple : {"lat": 48.8584, "lon": 2.347, "rayon": 300, "limite": 6}.',
      inputSchema: departsProchesInput,
    },
    runTool((args) => service.departsProches(args), logger, 'departs_proches'),
  );
}
