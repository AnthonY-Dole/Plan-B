import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { Logger } from '../../lib/logger.js';
import { velibProchesInput } from '../../schemas/transport.js';
import type { TransportService } from '../../services/transport.service.js';
import { runTool } from './result.js';

export function registerVelibProchesTool(
  server: McpServer,
  service: TransportService,
  logger?: Logger,
): void {
  server.registerTool(
    'velib_proches',
    {
      title: 'Stations Vélib’ autour de moi',
      description:
        "Retourne les stations Vélib' Métropole les plus proches d'une position GPS avec leur disponibilité en temps réel (vélos mécaniques/électriques, bornes libres). " +
        'Paramètres : lat (obligatoire, latitude WGS84), lon (obligatoire, longitude WGS84), rayon en mètres (50 à 1500, défaut 400), besoin (tous | velos pour prendre un vélo | bornes pour en déposer un, défaut tous), limite (1 à 30 stations, défaut 8). ' +
        'Retourne point, rayonMetres, besoin et stations triées par distance (id, nom, coordonnees, distanceMetres, velosDisponibles, velosMecaniques, velosElectriques, bornesDisponibles, capacite, locationPossible, retourPossible, derniereMaj). ' +
        'Pour un trajet à vélo complet, utiliser plutôt itineraire ou brief_trajet avec velib=true. Exemple : {"lat": 48.8584, "lon": 2.347, "rayon": 300, "besoin": "velos"}.',
      inputSchema: velibProchesInput,
    },
    runTool((args) => service.velibProches(args), logger, 'velib_proches'),
  );
}
