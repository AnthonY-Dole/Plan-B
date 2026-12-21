import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { Logger } from '../../lib/logger.js';
import { rechercherLieuInput } from '../../schemas/transport.js';
import type { TransportService } from '../../services/transport.service.js';
import { runTool } from './result.js';

export function registerRechercherLieuTool(
  server: McpServer,
  service: TransportService,
  logger?: Logger,
): void {
  server.registerTool(
    'rechercher_lieu',
    {
      title: 'Rechercher un lieu ou une ligne',
      description:
        "Recherche des arrêts/stations, adresses, lieux (POI) ou lignes de transport en Île-de-France à partir d'un texte libre. " +
        'À utiliser pour retrouver un identifiant, vérifier l’orthographe d’une station ou trouver le code d’une ligne (ex. "M1", "RER A") avant d’appeler etat_ligne, prochains_passages, horaires ou itineraire. ' +
        'Paramètres : q (texte recherché, 2 à 100 caractères), type (tous | arret | ligne | adresse | lieu, défaut "tous"), limite (1 à 20, défaut 5). ' +
        'Retourne une liste de résultats avec id, nom, type, libelle et coordonnees (null si non fournies pour un arrêt). ' +
        'Les résultats proviennent de l’API PRIM (Navitia). Exemple : {"q": "Châtelet", "type": "arret"}.',
      inputSchema: rechercherLieuInput,
    },
    runTool((args) => service.rechercherLieu(args), logger, 'rechercher_lieu'),
  );
}
