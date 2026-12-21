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

  it('ajoute les en-têtes CORS', async () => {
    const { app } = setupApp();
    const response = await app.request('/health', { headers: { Origin: 'https://exemple.test' } });
    expect(response.headers.get('access-control-allow-origin')).toBe('*');
  });
});
