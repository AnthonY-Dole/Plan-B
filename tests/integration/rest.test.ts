import { describe, expect, it } from 'vitest';
import { jsonResponse } from '../helpers/fake-prim.js';
import { setupApp } from '../helpers/setup.js';

async function getJson<T>(response: Response): Promise<T> {
  return (await response.json()) as T;
}

interface ErrorBody {
  error: { code: string; message: string; details?: { issues?: Array<{ champ: string }> } };
}

describe('API REST Hono', () => {
  it('GET /health', async () => {
    const { app } = setupApp();
    const response = await app.request('/health');
    expect(response.status).toBe(200);
    const body = await getJson<{ statut: string; service: string; heure: string }>(response);
    expect(body).toMatchObject({ statut: 'ok', service: 'planb' });
    expect(Number.isNaN(Date.parse(body.heure))).toBe(false);
  });

  it('GET /api/lieux valide et retourne les résultats', async () => {
    const { app } = setupApp();
    const response = await app.request('/api/lieux?q=Ch%C3%A2telet&type=arret&limite=1');
    expect(response.status).toBe(200);
    const body = await getJson<{ resultats: Array<{ nom: string; type: string }> }>(response);
    expect(body.resultats).toHaveLength(1);
    expect(body.resultats[0]).toMatchObject({ nom: 'Châtelet', type: 'arret' });
  });

  it('GET /api/trafic : résumé métro + RER par défaut, filtres ligne et mode', async () => {
    const { app } = setupApp();
    const defaut = await getJson<{
      filtres: { mode: string[] };
      resume: Record<string, number>;
      perturbations: unknown[];
    }>(await app.request('/api/trafic'));
    expect(defaut.filtres.mode).toEqual(['metro', 'rer']);
    expect(defaut.resume).toEqual({ bloquee: 1, perturbee: 1, information: 1 });

    const tous = await getJson<{ perturbations: unknown[] }>(
      await app.request('/api/trafic?mode=tous'),
    );
    expect(tous.perturbations).toHaveLength(5);

    const ligne = await getJson<{ perturbations: Array<{ id: string }> }>(
      await app.request('/api/trafic?ligne=RER%20A'),
    );
    expect(ligne.perturbations.map((p) => p.id)).toEqual(['d3']);
  });

  it('GET /api/lignes/:ligne/etat accepte les noms encodés', async () => {
    const { app } = setupApp();
    const response = await app.request('/api/lignes/RER%20A/etat');
    expect(response.status).toBe(200);
    const body = await getJson<{ ligne: { id: string }; etat: string }>(response);
    expect(body.ligne.id).toBe('line:IDFM:C01742');
    expect(body.etat).toBe('information');
  });

  it('GET /api/prochains-passages', async () => {
    const { app } = setupApp();
    const response = await app.request(
      '/api/prochains-passages?station=Ch%C3%A2telet&ligne=M1&limite=2',
    );
    expect(response.status).toBe(200);
    const body = await getJson<{ passages: Array<{ ligne: { code: string } }>; message?: string }>(
      response,
    );
    expect(body.passages).toHaveLength(2);
    expect(body.passages.every((p) => p.ligne.code === 'C01371')).toBe(true);
  });

  it('GET /api/horaires', async () => {
    const { app } = setupApp();
    const response = await app.request(
      '/api/horaires?station=Ch%C3%A2telet&ligne=M1&limite=2&duree=60',
    );
    expect(response.status).toBe(200);
    const body = await getJson<{ horaires: unknown[]; dureeMinutes: number }>(response);
    expect(body.horaires).toHaveLength(2);
    expect(body.dureeMinutes).toBe(60);
  });

  it('GET /api/itineraire (départ et arrivée)', async () => {
    const { app } = setupApp();
    const response = await app.request(
      '/api/itineraire?depart=Ch%C3%A2telet&arrivee=La%20D%C3%A9fense&heure=08:30&limite=1',
    );
    expect(response.status).toBe(200);
    const body = await getJson<{ itineraires: unknown[]; typeHeure: string }>(response);
    expect(body.itineraires).toHaveLength(1);
    expect(body.typeHeure).toBe('depart');
  });

  it('GET /api/itineraire : arriverPar=true en query string', async () => {
    const { app } = setupApp();
    const response = await app.request(
      '/api/itineraire?depart=Ch%C3%A2telet&arrivee=La%20D%C3%A9fense&heure=08:30&arriverPar=true',
    );
    expect(response.status).toBe(200);
    const body = await getJson<{ typeHeure: string }>(response);
    expect(body.typeHeure).toBe('arrivee');
  });

  it('retourne 400 VALIDATION_ERROR avec le détail des champs invalides', async () => {
    const { app } = setupApp();
    const invalidRequests: Array<[string, string]> = [
      ['/api/lieux', 'q'],
      ['/api/lieux?q=Ch%C3%A2telet&limite=abc', 'limite'],
      ['/api/lieux?q=Ch%C3%A2telet&type=ville', 'type'],
      ['/api/trafic?mode=avion', 'mode'],
      ['/api/prochains-passages', 'station'],
      ['/api/prochains-passages?station=Ch%C3%A2telet&limite=0', 'limite'],
      ['/api/horaires?station=Ch%C3%A2telet&date=25:99', 'date'],
      ['/api/horaires?station=Ch%C3%A2telet&duree=5', 'duree'],
      ['/api/itineraire?depart=Ch%C3%A2telet', 'arrivee'],
      ['/api/itineraire?depart=Ch%C3%A2telet&arrivee=La%20D%C3%A9fense&arriverPar=true', 'heure'],
      ['/api/itineraire?depart=Ch%C3%A2telet&arrivee=La%20D%C3%A9fense&heure=demain', 'heure'],
    ];
    for (const [url, field] of invalidRequests) {
      const response = await app.request(url);
      expect(response.status, url).toBe(400);
      const body = await getJson<ErrorBody>(response);
      expect(body.error.code, url).toBe('VALIDATION_ERROR');
      expect(
        body.error.details?.issues?.some((issue) => issue.champ === field),
        url,
      ).toBe(true);
    }
  });

  it('retourne 404 NOT_FOUND pour une ligne inconnue ou une route inconnue', async () => {
    const { app } = setupApp();
    const ligne = await app.request('/api/lignes/M99/etat');
    expect(ligne.status).toBe(404);
    expect((await getJson<ErrorBody>(ligne)).error.code).toBe('NOT_FOUND');

    const route = await app.request('/api/inexistant');
    expect(route.status).toBe(404);
    expect((await getJson<ErrorBody>(route)).error.code).toBe('NOT_FOUND');
  });

  it('retourne 404 NO_JOURNEY quand aucun itinéraire n’existe', async () => {
    const { app } = setupApp({
      '/v2/navitia/journeys': () => jsonResponse({ error: { id: 'no_solution' } }, 400),
    });
    const response = await app.request(
      '/api/itineraire?depart=Ch%C3%A2telet&arrivee=La%20D%C3%A9fense',
    );
    expect(response.status).toBe(404);
    const body = await getJson<ErrorBody>(response);
    expect(body.error.code).toBe('NO_JOURNEY');
  });

  it('mappe les erreurs PRIM : 429 → 503, 401 → 502 avec message sur la clé, réponse invalide → 502', async () => {
    const quota = setupApp({
      '/disruptions_bulk/disruptions/v2': () => jsonResponse({ error: { id: 'quota' } }, 429),
    });
    const quotaRes = await quota.app.request('/api/trafic');
    expect(quotaRes.status).toBe(503);
    expect((await getJson<ErrorBody>(quotaRes)).error.code).toBe('UPSTREAM_RATE_LIMITED');

    const refus = setupApp({
      '/disruptions_bulk/disruptions/v2': () => jsonResponse({}, 401),
    });
    const refusRes = await refus.app.request('/api/trafic');
    expect(refusRes.status).toBe(502);
    const refusBody = await getJson<ErrorBody>(refusRes);
    expect(refusBody.error.code).toBe('UPSTREAM_REJECTED');
    expect(refusBody.error.message).toContain('PRIM_API_KEY');

    const invalide = setupApp({
      '/disruptions_bulk/disruptions/v2': () => ({ disruptions: 'oups' }),
    });
    const invalideRes = await invalide.app.request('/api/trafic');
    expect(invalideRes.status).toBe(502);
    expect((await getJson<ErrorBody>(invalideRes)).error.code).toBe('UPSTREAM_BAD_RESPONSE');
  });

  it('GET /api/derniers-departs, /api/lignes/:ligne/arrets, /api/proches et /api/brief-trajet', async () => {
    const { app } = setupApp();
    const last = await app.request(
      '/api/derniers-departs?station=Ch%C3%A2telet&ligne=M1&date=2026-01-15T11:00:01',
    );
    expect(last.status).toBe(200);
    const lastBody = await getJson<{ derniersDeparts: Array<{ heure: string }> }>(last);
    expect(lastBody.derniersDeparts).toHaveLength(2);

    const stops = await app.request('/api/lignes/M1/arrets');
    expect(stops.status).toBe(200);
    const stopsBody = await getJson<{ arrets: Array<{ nom: string }> }>(stops);
    expect(stopsBody.arrets.map((a) => a.nom)).toEqual(['Argentine', 'Châtelet']);

    const nearby = await app.request('/api/proches?lat=48.8584&lon=2.347&rayon=300&limite=3');
    expect(nearby.status).toBe(200);
    const nearbyBody = await getJson<{ arrets: unknown[]; passages: unknown[] }>(nearby);
    expect(nearbyBody.arrets).toHaveLength(2);
    expect(nearbyBody.passages).toHaveLength(3);

    const brief = await app.request(
      '/api/brief-trajet?depart=Ch%C3%A2telet&arrivee=La%20D%C3%A9fense&accessible=true&correspondancesMax=2&eviterBus=false',
    );
    expect(brief.status).toBe(200);
    const briefBody = await getJson<{
      itineraire: { dureeMinutes: number };
      alertes: unknown[];
    }>(brief);
    expect(briefBody.itineraire.dureeMinutes).toBe(25);
    expect(briefBody.alertes).toHaveLength(1);
  });

  it('valide les nouvelles entrées (booléens, bornes, favoris)', async () => {
    const { app } = setupApp();
    const invalid: Array<[string, string]> = [
      ['/api/proches', 'lat'],
      ['/api/proches?lat=200&lon=2.347', 'lat'],
      ['/api/proches?lat=48.85&lon=2.347&rayon=10', 'rayon'],
      ['/api/brief-trajet?depart=Ch%C3%A2telet', 'arrivee'],
      [
        '/api/itineraire?depart=Ch%C3%A2telet&arrivee=La%20D%C3%A9fense&correspondancesMax=9',
        'correspondancesMax',
      ],
      ['/api/derniers-departs?station=Ch%C3%A2telet&date=25:99', 'date'],
    ];
    for (const [url, field] of invalid) {
      const response = await app.request(url);
      expect(response.status, url).toBe(400);
      const body = await getJson<ErrorBody>(response);
      expect(body.error.code).toBe('VALIDATION_ERROR');
      expect(
        body.error.details?.issues?.some((issue) => issue.champ === field),
        url,
      ).toBe(true);
    }

    const favorite = await app.request('/api/prochains-passages?station=domicile');
    expect(favorite.status).toBe(400);
    expect((await getJson<ErrorBody>(favorite)).error.message).toContain('HOME_PLACE');

    const unknownLine = await app.request('/api/lignes/M99/arrets');
    expect(unknownLine.status).toBe(404);
  });

  it('utilise les favoris HOME_PLACE / WORK_PLACE configurés', async () => {
    const { app } = setupApp({}, { config: { homePlace: 'Châtelet', workPlace: 'La Défense' } });
    const passages = await app.request('/api/prochains-passages?station=domicile&limite=2');
    expect(passages.status).toBe(200);
    expect(await passages.json()).toMatchObject({
      arret: { id: 'stop_area:IDFM:42587', nom: 'Châtelet' },
    });

    const brief = await app.request('/api/brief-trajet?depart=domicile&arrivee=travail');
    expect(brief.status).toBe(200);
    const body = await getJson<{ depart: { nom: string }; arrivee: { nom: string } }>(brief);
    expect(body.depart.nom).toBe('Châtelet');
    expect(body.arrivee.nom).toBe('La Défense');
  });

  it('GET /api/velib/proches et option velib sur /api/itineraire et /api/brief-trajet', async () => {
    const { app } = setupApp();
    const velib = await app.request(
      '/api/velib/proches?lat=48.8584&lon=2.347&rayon=300&besoin=bornes',
    );
    expect(velib.status).toBe(200);
    const velibBody = await getJson<{ stations: Array<{ nom: string }> }>(velib);
    expect(velibBody.stations.map((s) => s.nom)).toEqual(['Station vide', 'Halles - Bourdonnais']);

    const itineraire = await app.request(
      '/api/itineraire?depart=Ch%C3%A2telet&arrivee=La%20D%C3%A9fense&velib=true&limite=1',
    );
    expect(itineraire.status).toBe(200);
    const itineraireBody = await getJson<{
      velib: {
        disponible: boolean;
        stationDepart: { nom: string };
        stationArrivee: { nom: string };
      };
    }>(itineraire);
    expect(itineraireBody.velib).toMatchObject({
      disponible: true,
      stationDepart: { nom: 'Halles - Bourdonnais' },
      stationArrivee: { nom: 'La Défense - Grande Arche' },
    });

    const brief = await app.request(
      '/api/brief-trajet?depart=Ch%C3%A2telet&arrivee=La%20D%C3%A9fense&velib=true',
    );
    expect(brief.status).toBe(200);
    expect(await brief.json()).toMatchObject({ velib: { disponible: true } });

    const invalid = await app.request('/api/velib/proches?lat=48.85&lon=2.34&besoin=avion');
    expect(invalid.status).toBe(400);
    const invalidBody = await getJson<ErrorBody>(invalid);
    expect(invalidBody.error.details?.issues?.some((issue) => issue.champ === 'besoin')).toBe(true);

    const outOfRange = await app.request('/api/velib/proches?lat=48.85&lon=2.34&rayon=10');
    expect(outOfRange.status).toBe(400);
  });

  it('ajoute les en-têtes CORS', async () => {
    const { app } = setupApp();
    const response = await app.request('/health', { headers: { Origin: 'https://exemple.test' } });
    expect(response.headers.get('access-control-allow-origin')).toBe('*');
  });
});
