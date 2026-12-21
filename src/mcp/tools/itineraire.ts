import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { Logger } from '../../lib/logger.js';
import { itineraireInput } from '../../schemas/transport.js';
import type { TransportService } from '../../services/transport.service.js';
import { runTool } from './result.js';

export function registerItineraireTool(
  server: McpServer,
  service: TransportService,
  logger?: Logger,
): void {
  server.registerTool(
    'itineraire',
    {
      title: 'Calcul d’itinéraire en transports en commun',
      description:
        "Calcule un ou plusieurs itinéraires en transports en commun (métro, RER, train, tram, bus, marche) entre deux lieux d'Île-de-France via le calculateur PRIM (Navitia). " +
        'Paramètres : depart et arrivee (obligatoires : nom d’arrêt, adresse ou lieu, ex. "Châtelet", "Tour Eiffel"), heure (optionnel, défaut maintenant : HH:mm, YYYY-MM-DDTHH:mm, ISO 8601 avec fuseau ou YYYYMMDDTHHMMSS), arriverPar (optionnel, booléen : si true, heure est l’heure d’arrivée souhaitée et heure devient obligatoire), limite (1 à 10, défaut 3). ' +
        'Retourne depart, arrivee (nom résolu et coordonnées), heure, typeHeure (depart | arrivee) et itineraires triés : dureeMinutes, depart, arrivee, correspondances, statut et sections (transport_public avec ligne et direction, rue/marche, attente, correspondance). ' +
        'S’il n’existe aucun trajet, l’outil répond avec une erreur NO_JOURNEY ; proposer alors une autre heure ou un autre lieu. Exemple : {"depart": "Châtelet", "arrivee": "La Défense", "heure": "08:30"}.',
      inputSchema: itineraireInput,
    },
    runTool((args) => service.itineraire(args), logger, 'itineraire'),
  );
}
