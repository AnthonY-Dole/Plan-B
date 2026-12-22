import { Hono } from 'hono';
import type { TransportController } from '../controllers/transport.controller.js';

export function createRestRoutes(controller: TransportController): Hono {
  const routes = new Hono();

  routes.get('/health', (c) =>
    c.json({ statut: 'ok', service: 'planb', heure: new Date().toISOString() }),
  );

  routes.get('/api/lieux', controller.rechercherLieu);
  routes.get('/api/trafic', controller.etatTrafic);
  routes.get('/api/lignes/:ligne/etat', controller.etatLigne);
  routes.get('/api/prochains-passages', controller.prochainsPassages);
  routes.get('/api/horaires', controller.horaires);
  routes.get('/api/itineraire', controller.itineraire);
  routes.get('/api/brief-trajet', controller.briefTrajet);
  routes.get('/api/derniers-departs', controller.derniersDeparts);
  routes.get('/api/lignes/:ligne/arrets', controller.arretsLigne);
  routes.get('/api/proches', controller.departsProches);
  routes.get('/api/velib/proches', controller.velibProches);

  return routes;
}
