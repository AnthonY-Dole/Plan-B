import type { Context } from 'hono';
import { parseInput } from '../http/validation.js';
import {
  arretsLigneInput,
  briefTrajetInput,
  departsProchesInput,
  derniersDepartsInput,
  etatLigneInput,
  etatTraficInput,
  horairesInput,
  itineraireInput,
  prochainsPassagesInput,
  rechercherLieuInput,
  velibProchesInput,
} from '../schemas/transport.js';
import type { TransportService } from '../services/transport.service.js';

/** Contrôleurs REST : validation de l'entrée puis appel du service, la réponse part en JSON. */
export function createTransportController(service: TransportService) {
  return {
    rechercherLieu: async (c: Context) =>
      c.json(await service.rechercherLieu(parseInput(rechercherLieuInput, c.req.query()))),

    etatTrafic: async (c: Context) =>
      c.json(await service.etatTrafic(parseInput(etatTraficInput, c.req.query()))),

    etatLigne: async (c: Context) =>
      c.json(
        await service.etatLigne(parseInput(etatLigneInput, { ligne: c.req.param('ligne') ?? '' })),
      ),

    prochainsPassages: async (c: Context) =>
      c.json(await service.prochainsPassages(parseInput(prochainsPassagesInput, c.req.query()))),

    horaires: async (c: Context) =>
      c.json(await service.horaires(parseInput(horairesInput, c.req.query()))),

    itineraire: async (c: Context) =>
      c.json(await service.itineraire(parseInput(itineraireInput, c.req.query()))),

    briefTrajet: async (c: Context) =>
      c.json(await service.briefTrajet(parseInput(briefTrajetInput, c.req.query()))),

    derniersDeparts: async (c: Context) =>
      c.json(await service.derniersDeparts(parseInput(derniersDepartsInput, c.req.query()))),

    arretsLigne: async (c: Context) =>
      c.json(
        await service.arretsLigne(
          parseInput(arretsLigneInput, { ligne: c.req.param('ligne') ?? '' }),
        ),
      ),

    departsProches: async (c: Context) =>
      c.json(await service.departsProches(parseInput(departsProchesInput, c.req.query()))),

    velibProches: async (c: Context) =>
      c.json(await service.velibProches(parseInput(velibProchesInput, c.req.query()))),
  };
}

export type TransportController = ReturnType<typeof createTransportController>;
