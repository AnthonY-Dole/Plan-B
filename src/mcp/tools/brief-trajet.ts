import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { Logger } from '../../lib/logger.js';
import { briefTrajetInput } from '../../schemas/transport.js';
import type { TransportService } from '../../services/transport.service.js';
import { runTool } from './result.js';

export function registerBriefTrajetTool(
  server: McpServer,
  service: TransportService,
  logger?: Logger,
): void {
  server.registerTool(
    'brief_trajet',
    {
      title: 'Résumé de trajet (meilleur itinéraire + alertes)',
      description:
        'Répond en un seul appel à « comment je vais au travail / à la maison, et est-ce que ça circule ? » : calcule le meilleur itinéraire et remonte les perturbations en cours sur les lignes empruntées. ' +
        'Paramètres : depart et arrivee (obligatoires : nom d’arrêt, adresse, lieu ou favori "domicile"/"travail" si HOME_PLACE/WORK_PLACE sont configurés), heure (optionnel, défaut maintenant), arriverPar (optionnel : si true, heure est l’heure d’arrivée), accessible (optionnel : trajets accessibles PMR), correspondancesMax (0 à 4), eviterBus (booléen), velib (booléen : ajoute l’option Vélib’). ' +
        'Retourne depart, arrivee, heure, typeHeure, itineraire (dureeMinutes, depart, arrivee, correspondances, statut, alertes, sections) et alertes (perturbations par ligne utilisée). ' +
        'Si les perturbations sont momentanément indisponibles, l’itinéraire est quand même retourné avec alertesIndisponibles=true. Exemple : {"depart": "domicile", "arrivee": "travail"}.',
      inputSchema: briefTrajetInput,
    },
    runTool((args) => service.briefTrajet(args), logger, 'brief_trajet'),
  );
}
