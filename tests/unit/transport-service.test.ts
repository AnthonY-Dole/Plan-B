import { describe, expect, it } from 'vitest';
import { AppError } from '../../src/lib/errors.js';
import { detectMode, lineAliases } from '../../src/services/transport.service.js';
import { jsonResponse } from '../helpers/fake-prim.js';
import {
  buildJourneys,
  buildVisits,
  ids,
  stopMonitoringResponse,
  stopVisit,
} from '../helpers/fixtures.js';
import { setupService } from '../helpers/setup.js';

async function catchAppError(promise: Promise<unknown>): Promise<AppError> {
  try {
    await promise;
  } catch (error) {
    expect(error).toBeInstanceOf(AppError);
    return error as AppError;
  }
  throw new Error('La promesse aurait dû échouer');
}

describe('helpers de lignes', () => {
  it('detectMode normalise les libellés PRIM/Navitia', () => {
    expect(detectMode('Metro')).toBe('metro');
    expect(detectMode('Métro')).toBe('metro');
    expect(detectMode('RER')).toBe('rer');
    expect(detectMode('RapidTransit')).toBe('rer');
    expect(detectMode('Tramway')).toBe('tram');
    expect(detectMode('Train')).toBe('transilien');
    expect(detectMode('LocalTrain')).toBe('transilien');
    expect(detectMode('Bus')).toBe('bus');
    expect(detectMode('Funiculaire')).toBe('autre');
    expect(detectMode(null)).toBe('autre');
  });

  it('lineAliases rapproche les écritures usuelles', () => {
    const metro1 = lineAliases('M1', 'Métro 1');
    expect(metro1.has('m1')).toBe(true);
    expect(metro1.has('1')).toBe(true);
    expect(metro1.has('metro 1')).toBe(true);
    const rerA = lineAliases('A', 'RER A');
    expect(rerA.has('a')).toBe(true);
    expect(rerA.has('rer a')).toBe(true);
    const tram = lineAliases('T3a', 'Tramway T3a');
    expect(tram.has('t3a')).toBe(true);
    expect(tram.has('3a')).toBe(true);
  });
});

describe('rechercherLieu', () => {
  it('retourne les arrêts, adresses et lieux avec leur type normalisé', async () => {
    const { service } = setupService();
    const result = await service.rechercherLieu({ q: 'Châtelet', type: 'tous', limite: 10 });
    expect(result.resultats.length).toBe(3);
    expect(result.resultats[0]).toMatchObject({
      type: 'arret',
      nom: 'Châtelet',
      coordonnees: null,
    });
    expect(result.resultats.map((r) => r.type)).toEqual(['arret', 'arret', 'adresse']);
  });

  it('filtre par type arret et respecte la limite', async () => {
    const { service } = setupService();
    const arrets = await service.rechercherLieu({ q: 'Châtelet', type: 'arret', limite: 1 });
    expect(arrets.resultats).toHaveLength(1);
    expect(arrets.resultats[0]?.type).toBe('arret');

    const adresses = await service.rechercherLieu({ q: 'Châtelet', type: 'adresse', limite: 5 });
    expect(adresses.resultats.map((r) => r.nom)).toEqual(['Rue de Châtelet']);
    expect(adresses.resultats[0]).toMatchObject({ coordonnees: { lat: 48.858, lon: 2.346 } });
  });

  it('cherche des lignes via pt_objects', async () => {
    const { service, fake } = setupService();
    const result = await service.rechercherLieu({ q: 'RER', type: 'ligne', limite: 2 });
    expect(result.resultats).toHaveLength(2);
    expect(result.resultats[0]).toMatchObject({
      type: 'ligne',
      nom: 'RER A',
      code: 'A',
      mode: 'rer',
    });
    expect(fake.calls[0]?.params.get('type[]')).toBe('line');
    expect(fake.calls[0]?.params.get('q')).toBe('RER');
  });

  it('renvoie une liste vide avec message quand rien ne correspond', async () => {
    const { service } = setupService();
    const result = await service.rechercherLieu({ q: 'Inconnu', type: 'tous', limite: 5 });
    expect(result.resultats).toEqual([]);
    expect(result.message).toContain('Aucun résultat');
  });
});

describe('résolution des lignes (heuristique)', () => {
  const cases: Array<[string, string, string]> = [
    ['M1', ids.m1, 'metro'],
    ['m1', ids.m1, 'metro'],
    ['Métro 1', ids.m1, 'metro'],
    ['1', ids.m1, 'metro'],
    ['ligne 1', ids.m1, 'metro'],
    ['RER A', ids.rerA, 'rer'],
    ['rer a', ids.rerA, 'rer'],
    ['A', ids.rerA, 'rer'],
    ['RER B', ids.rerB, 'rer'],
    ['T3a', ids.t3a, 'tram'],
    ['3a', ids.t3a, 'tram'],
    ['Transilien N', ids.transilienN, 'transilien'],
  ];

  it.each(cases)('« %s » → %s', async (query, expectedId, expectedMode) => {
    const { service } = setupService();
    const line = await service.resolveLine(query);
    expect(line.id).toBe(expectedId);
    expect(line.mode).toBe(expectedMode);
  });

  it('accepte un identifiant de ligne direct', async () => {
    const { service, fake } = setupService();
    const line = await service.resolveLine('line:IDFM:C01742');
    expect(line).toEqual({
      id: 'line:IDFM:C01742',
      nom: 'line:IDFM:C01742',
      code: null,
      mode: 'autre',
    });
    expect(fake.calls).toHaveLength(0);
  });

  it('renvoie NOT_FOUND pour une ligne inexistante, y compris avec préfixe de mode', async () => {
    const { service } = setupService();
    for (const query of ['M99', 'RER Z', 'Ligne fantôme']) {
      const error = await catchAppError(service.resolveLine(query));
      expect(error.code).toBe('NOT_FOUND');
    }
  });

  it('renvoie NOT_FOUND si pt_objects est vide', async () => {
    const { service } = setupService({ '/v2/navitia/pt_objects': () => ({ pt_objects: [] }) });
    const error = await catchAppError(service.resolveLine('M1'));
    expect(error.code).toBe('NOT_FOUND');
  });
});

describe('etatTrafic', () => {
  it('par défaut, ne montre que les perturbations métro et RER', async () => {
    const { service } = setupService();
    const result = await service.etatTrafic({});
    expect(result.filtres).toEqual({ mode: ['metro', 'rer'] });
    expect(result.perturbations.map((p) => p.id).sort()).toEqual(['d1', 'd2', 'd3']);
    expect(result.resume).toEqual({ bloquee: 1, perturbee: 1, information: 1 });
  });

  it('normalise les perturbations (gravité, périodes, lignes liées)', async () => {
    const { service } = setupService();
    const result = await service.etatTrafic({});
    const d1 = result.perturbations.find((p) => p.id === 'd1')!;
    expect(d1).toMatchObject({
      titre: 'Trafic perturbé sur la ligne 1',
      gravite: 'perturbee',
      graviteSource: 'PERTURBEE',
      derniereMaj: '2026-01-15T09:00:00+01:00',
    });
    expect(d1.periodes).toEqual([
      { debut: '2026-01-15T05:00:00+01:00', fin: '2026-01-15T12:00:00+01:00' },
    ]);
    expect(d1.lignes).toEqual([{ id: ids.m1, nom: 'Métro 1', code: 'M1', mode: 'metro' }]);

    const d2 = result.perturbations.find((p) => p.id === 'd2')!;
    expect(d2.gravite).toBe('bloquee');
    expect(d2.periodes).toHaveLength(2);
    expect(d2.derniereMaj).toBe('2026-01-14T18:00:00+01:00');
  });

  it('filtre par mode', async () => {
    const { service } = setupService();
    const rer = await service.etatTrafic({ mode: 'rer' });
    expect(rer.filtres).toEqual({ mode: ['rer'] });
    expect(rer.perturbations.map((p) => p.id).sort()).toEqual(['d2', 'd3']);

    const bus = await service.etatTrafic({ mode: 'bus' });
    expect(bus.perturbations.map((p) => p.id)).toEqual(['d4']);
  });

  it('mode "tous" inclut aussi les perturbations non rattachées à une ligne', async () => {
    const { service } = setupService();
    const result = await service.etatTrafic({ mode: 'tous' });
    expect(result.filtres).toEqual({ mode: 'tous' });
    expect(result.perturbations.map((p) => p.id).sort()).toEqual(['d1', 'd2', 'd3', 'd4', 'd5']);
    const orphan = result.perturbations.find((p) => p.id === 'd5')!;
    expect(orphan.lignes).toEqual([]);
    expect(orphan.periodes).toEqual([]);
    expect(orphan.derniereMaj).toBe('2026-01-15T08:00:00+01:00');
  });

  it('filtre par ligne (nom ou identifiant direct) et ignore le mode', async () => {
    const { service } = setupService();
    const byName = await service.etatTrafic({ ligne: 'RER A', mode: 'bus' });
    expect(byName.filtres).toEqual({
      ligne: { id: ids.rerA, nom: 'RER A', code: 'A', mode: 'rer' },
    });
    expect(byName.perturbations.map((p) => p.id)).toEqual(['d3']);

    const byId = await service.etatTrafic({ ligne: ids.m1 });
    expect(byId.perturbations.map((p) => p.id)).toEqual(['d1']);
  });

  it('retourne une liste vide pour une ligne sans perturbation', async () => {
    const { service } = setupService();
    const result = await service.etatTrafic({ ligne: 'T3a' });
    expect(result.perturbations).toEqual([]);
    expect(result.resume).toEqual({ bloquee: 0, perturbee: 0, information: 0 });
  });

  it('propage les erreurs PRIM (quota)', async () => {
    const { service } = setupService({
      '/disruptions_bulk/disruptions/v2': () => jsonResponse({ error: { id: 'quota' } }, 429),
    });
    const error = await catchAppError(service.etatTrafic({}));
    expect(error.code).toBe('UPSTREAM_RATE_LIMITED');
  });

  it('garde les champs optionnels absents ou null sans faire échouer la validation', async () => {
    const { service } = setupService({
      '/disruptions_bulk/disruptions/v2': () => ({
        disruptions: [
          {
            id: 'x',
            severity: 'INFORMATION',
            applicationPeriods: [{ begin: '20260115T050000', end: null }],
            tags: ['metro'],
            cause: null,
            lastUpdate: null,
          },
        ],
        lines: [],
      }),
    });
    const result = await service.etatTrafic({ mode: 'tous' });
    expect(result.perturbations[0]).toMatchObject({
      id: 'x',
      titre: 'Perturbation',
      message: '',
      gravite: 'information',
      periodes: [{ debut: '2026-01-15T05:00:00+01:00', fin: null }],
      derniereMaj: null,
    });
  });
});

describe('etatLigne', () => {
  it('agrège l’état d’une ligne : bloquée, perturbée, information ou normale', async () => {
    const { service } = setupService();
    const rerB = await service.etatLigne({ ligne: 'RER B' });
    expect(rerB.ligne).toMatchObject({ id: ids.rerB, mode: 'rer' });
    expect(rerB.etat).toBe('bloquee');
    expect(rerB.perturbations.map((p) => p.id)).toEqual(['d2']);

    const m1 = await service.etatLigne({ ligne: 'M1' });
    expect(m1.etat).toBe('perturbee');

    const rerA = await service.etatLigne({ ligne: 'RER A' });
    expect(rerA.etat).toBe('information');

    const t3a = await service.etatLigne({ ligne: 'T3a' });
    expect(t3a.etat).toBe('normale');
    expect(t3a.perturbations).toEqual([]);
  });

  it('renvoie NOT_FOUND pour une ligne inconnue', async () => {
    const { service } = setupService();
    const error = await catchAppError(service.etatLigne({ ligne: 'M99' }));
    expect(error.code).toBe('NOT_FOUND');
  });
});

describe('prochainsPassages', () => {
  it('normalise, trie et limite les passages temps réel', async () => {
    const { service, fake } = setupService();
    const result = await service.prochainsPassages({
      station: 'Châtelet',
      direction: undefined,
      limite: 6,
    });
    expect(result.arret).toEqual({ id: ids.chatelet, nom: 'Châtelet' });
    expect(result.passages.map((p) => p.heurePrevue)).toEqual([
      '2026-01-15T11:02:00+01:00',
      '2026-01-15T11:04:00+01:00',
      '2026-01-15T11:05:00+01:00',
      '2026-01-15T11:07:00+01:00',
    ]);
    expect(result.passages[0]).toMatchObject({
      ligne: { id: ids.rerA, code: 'C01742', nom: 'A' },
      direction: 'Saint-Germain-en-Laye',
      statut: 'a_l_heure',
      retardMinutes: 0,
      dansMinutes: 2,
    });
    const m1 = result.passages[2]!;
    expect(m1).toMatchObject({
      ligne: { id: ids.m1, code: 'C01371', nom: 'M1' },
      direction: 'La Défense',
      heureTheorique: '2026-01-15T11:03:00+01:00',
      heurePrevue: '2026-01-15T11:05:00+01:00',
      retardMinutes: 2,
      statut: 'retarde',
      quai: '1',
      dansMinutes: 5,
    });
    expect(result.message).toBeUndefined();

    const call = fake.calls.find((c) => c.path === '/stop-monitoring')!;
    expect(call.params.get('MonitoringRef')).toBe('STIF:StopArea:SP:42587:');
    expect(call.params.has('LineRef')).toBe(false);
  });

  it('filtre sur une ligne : ajoute LineRef et ne garde que ses passages', async () => {
    const { service, fake } = setupService();
    const result = await service.prochainsPassages({ station: 'Châtelet', ligne: 'M1', limite: 6 });
    expect(result.ligne).toEqual({ id: ids.m1, nom: 'Métro 1', code: 'M1', mode: 'metro' });
    expect(result.passages).toHaveLength(2);
    expect(result.passages.every((p) => p.ligne.code === 'C01371')).toBe(true);
    const call = fake.calls.find((c) => c.path === '/stop-monitoring')!;
    expect(call.params.get('LineRef')).toBe('STIF:Line::C01371:');
  });

  it('filtre sur la direction (insensible aux accents et à la casse)', async () => {
    const { service } = setupService();
    const result = await service.prochainsPassages({
      station: 'Châtelet',
      ligne: 'M1',
      direction: 'vincennes',
      limite: 6,
    });
    expect(result.passages).toHaveLength(1);
    expect(result.passages[0]?.direction).toBe('Château de Vincennes');
    expect(result.passages[0]?.statut).toBe('a_l_heure');

    const accent = await service.prochainsPassages({
      station: 'Châtelet',
      ligne: 'M1',
      direction: 'château',
      limite: 6,
    });
    expect(accent.passages).toHaveLength(1);
  });

  it('marque les trains supprimés', async () => {
    const { service } = setupService();
    const result = await service.prochainsPassages({
      station: 'Châtelet',
      ligne: 'RER B',
      limite: 6,
    });
    expect(result.passages[0]).toMatchObject({ statut: 'supprime', statutSource: 'cancelled' });
  });

  it('respecte la limite après tri', async () => {
    const { service } = setupService();
    const result = await service.prochainsPassages({ station: 'Châtelet', limite: 2 });
    expect(result.passages).toHaveLength(2);
    expect(result.passages[0]?.ligne.code).toBe('C01742');
  });

  it('gère une liste vide (couverture temps réel partielle) avec un message', async () => {
    const empty = setupService({ '/stop-monitoring': () => stopMonitoringResponse([]) });
    const emptyResult = await empty.service.prochainsPassages({ station: 'Châtelet', limite: 6 });
    expect(emptyResult.passages).toEqual([]);
    expect(emptyResult.message).toContain('couverture temps réel est partielle');

    const otherLine = setupService({
      '/stop-monitoring': () =>
        stopMonitoringResponse([
          stopVisit({
            lineCode: 'C01742',
            lineName: 'A',
            direction: 'Boissy-Saint-Léger',
            aimed: '2026-01-15T10:05:00Z',
          }),
        ]),
    });
    const lineResult = await otherLine.service.prochainsPassages({
      station: 'Châtelet',
      ligne: 'M1',
      limite: 6,
    });
    expect(lineResult.passages).toEqual([]);
    expect(lineResult.message).toContain('M1');

    const direction = await otherLine.service.prochainsPassages({
      station: 'Châtelet',
      direction: 'Nation',
      limite: 6,
    });
    expect(direction.passages).toEqual([]);
    expect(direction.message).toContain('Nation');
  });

  it('tolère les valeurs SIRI en tableau et les statuts absents', async () => {
    const visit = {
      LineRef: { value: ['STIF:Line::C01371:', 'autre'] },
      PublishedLineName: { value: 'M1' },
      DirectionName: [{ value: 'La Défense' }],
      MonitoredCall: {
        AimedArrivalTime: '2026-01-15T10:01:00Z',
        ExpectedArrivalTime: '2026-01-15T10:01:30Z',
        DestinationDisplay: [{ value: 'La Défense' }],
      },
    };
    const { service } = setupService({
      '/stop-monitoring': () => stopMonitoringResponse([visit]),
    });
    const result = await service.prochainsPassages({ station: 'Châtelet', limite: 6 });
    expect(result.passages).toHaveLength(1);
    expect(result.passages[0]).toMatchObject({
      direction: 'La Défense',
      destination: 'La Défense',
      heurePrevue: '2026-01-15T11:01:30+01:00',
      statut: 'inconnu',
      quai: null,
      dansMinutes: 2,
    });
  });

  it('ignore les visites sans heure exploitable et lit la première livraison si c’est un objet', async () => {
    const visits = buildVisits().slice(0, 1);
    const { service } = setupService({
      '/stop-monitoring': () => ({
        Siri: {
          ServiceDelivery: {
            StopMonitoringDelivery: {
              MonitoredStopVisit: [
                { MonitoredVehicleJourney: { LineRef: { value: 'STIF:Line::C1:' } } },
                { MonitoredVehicleJourney: visits[0] },
                { MonitoredVehicleJourney: undefined },
              ],
            },
          },
        },
      }),
    });
    const result = await service.prochainsPassages({ station: 'Châtelet', limite: 6 });
    expect(result.passages).toHaveLength(1);
  });

  it('ignore les passages déjà partis depuis plus de 2 minutes', async () => {
    const stale = stopVisit({
      lineCode: 'C01371',
      lineName: 'M1',
      direction: 'La Défense',
      aimed: '2026-01-15T09:50:00Z',
    });
    const fresh = buildVisits()[0]!;
    const { service } = setupService({
      '/stop-monitoring': () => stopMonitoringResponse([stale, fresh]),
    });
    const result = await service.prochainsPassages({ station: 'Châtelet', limite: 6 });
    expect(result.passages).toHaveLength(1);
    expect(result.passages[0]?.direction).toBe('La Défense');
    expect(result.passages[0]?.dansMinutes).toBe(5);
  });

  it('renvoie NOT_FOUND pour une station inconnue', async () => {
    const { service } = setupService();
    const error = await catchAppError(
      service.prochainsPassages({ station: 'Station Inexistante', limite: 6 }),
    );
    expect(error.code).toBe('NOT_FOUND');
    expect(error.message).toContain('Station Inexistante');
  });
});

describe('horaires', () => {
  it('retourne les prochains départs théoriques triés et limités', async () => {
    const { service, fake } = setupService();
    const result = await service.horaires({
      station: 'Châtelet',
      date: undefined,
      duree: 120,
      limite: 5,
    });
    expect(result.arret).toEqual({ id: ids.chatelet, nom: 'Châtelet' });
    expect(result.debut).toBe('2026-01-15T11:00:00+01:00');
    expect(result.dureeMinutes).toBe(120);
    expect(result.horaires.map((h) => h.heure)).toEqual([
      '2026-01-15T11:01:00+01:00',
      '2026-01-15T11:02:00+01:00',
      '2026-01-15T11:03:00+01:00',
      '2026-01-15T11:04:00+01:00',
      '2026-01-15T11:05:00+01:00',
    ]);
    expect(result.horaires[0]).toMatchObject({
      ligne: { id: ids.rerA, code: 'A', nom: 'RER A', mode: 'rer' },
      direction: 'Saint-Germain-en-Laye',
      tempsReel: false,
    });
    const rerB = result.horaires.find((h) => h.ligne.code === 'B')!;
    expect(rerB).toMatchObject({ heureTheorique: '2026-01-15T11:03:00+01:00', tempsReel: true });

    const call = fake.calls.find((c) => c.path.endsWith('/stop_schedules'))!;
    expect(call.params.get('from_datetime')).toBe('20260115T110000');
    expect(call.params.get('duration')).toBe('7200');
    expect(call.params.get('data_freshness')).toBe('base_schedule');
    expect(call.params.get('items_per_schedule')).toBe('5');
    // Sans count élevé, Navitia ne renvoie que 10 stop_schedules (par défaut) et peut rater la ligne.
    expect(call.params.get('count')).toBe('1000');
  });

  it('enchaîne les pages de stop_schedules quand total_result dépasse la première page', async () => {
    const { service, fake } = setupService({
      '/v2/navitia/stop_areas/stop_area:IDFM:42587/stop_schedules': (url) => {
        const page = Number(url.searchParams.get('start_page') ?? '0');
        return {
          pagination: { total_result: 2, items_on_page: 1, start_page: page },
          stop_schedules: [
            {
              display_informations: {
                code: page === 0 ? 'M1' : 'A',
                name: page === 0 ? '1' : 'A',
                direction: 'Dir',
                physical_mode: 'Métro',
              },
              route: {
                line: {
                  id: page === 0 ? ids.m1 : ids.rerA,
                  code: page === 0 ? '1' : 'A',
                  name: page === 0 ? '1' : 'A',
                },
              },
              date_times: [{ date_time: page === 0 ? '20260115T110200' : '20260115T110300' }],
            },
          ],
        };
      },
    });
    const result = await service.horaires({ station: 'Châtelet', duree: 60, limite: 10 });
    expect(result.horaires.map((h) => h.ligne.code)).toEqual(['1', 'A']);
    const calls = fake.calls.filter((c) => c.path.endsWith('/stop_schedules'));
    expect(calls.map((c) => c.params.get('start_page'))).toEqual([null, '1']);
  });

  it('filtre sur une ligne et utilise heureTheorique à défaut', async () => {
    const { service } = setupService({
      '/v2/navitia/stop_areas/stop_area:IDFM:42587/stop_schedules': () => ({
        stop_schedules: [
          {
            display_informations: {
              code: 'M1',
              name: 'Métro 1',
              direction: 'La Défense',
              physical_mode: 'Métro',
            },
            route: { line: { id: ids.m1, code: 'M1', name: 'Métro 1' } },
            date_times: [{ date_time: '20260115T110200' }],
          },
        ],
      }),
    });
    const result = await service.horaires({
      station: 'Châtelet',
      ligne: 'M1',
      date: undefined,
      duree: 60,
      limite: 10,
    });
    expect(result.horaires).toHaveLength(1);
    expect(result.horaires[0]).toMatchObject({
      heure: '2026-01-15T11:02:00+01:00',
      heureTheorique: null,
      tempsReel: false,
    });

    const other = await service.horaires({
      station: 'Châtelet',
      ligne: 'RER A',
      date: undefined,
      duree: 60,
      limite: 10,
    });
    expect(other.horaires).toEqual([]);
    expect(other.message).toContain('RER A');
  });

  it('accepte une date au format HH:mm, YYYY-MM-DD ou ISO', async () => {
    const { service, fake } = setupService();
    await service.horaires({ station: 'Châtelet', date: '12:30', duree: 15, limite: 3 });
    expect(
      fake.calls
        .filter((c) => c.path.endsWith('/stop_schedules'))
        .at(-1)
        ?.params.get('from_datetime'),
    ).toBe('20260115T123000');

    await service.horaires({ station: 'Châtelet', date: '2026-01-15', duree: 15, limite: 3 });
    expect(
      fake.calls
        .filter((c) => c.path.endsWith('/stop_schedules'))
        .at(-1)
        ?.params.get('from_datetime'),
    ).toBe('20260115T110000');

    await service.horaires({
      station: 'Châtelet',
      date: '2026-01-16T08:00:00Z',
      duree: 15,
      limite: 3,
    });
    expect(
      fake.calls
        .filter((c) => c.path.endsWith('/stop_schedules'))
        .at(-1)
        ?.params.get('from_datetime'),
    ).toBe('20260116T090000');
  });

  it('refuse une date passée (format date seule)', async () => {
    const { service } = setupService();
    const error = await catchAppError(
      service.horaires({ station: 'Châtelet', date: '2026-01-14', duree: 60, limite: 5 }),
    );
    expect(error.code).toBe('VALIDATION_ERROR');
  });

  it('convertit les erreurs Navitia métier en liste vide avec message ou erreur de validation', async () => {
    const cases: Array<[string, string, string]> = [
      ['no_departure_this_day', 'empty', 'no_departure_this_day'],
      ['no_active_circulation_this_day', 'empty', 'no_active_circulation_this_day'],
      ['terminus', 'empty', 'terminus'],
      ['date_out_of_bounds', 'VALIDATION_ERROR', ''],
      ['unknown_object', 'NOT_FOUND', ''],
    ];
    for (const [upstreamId, expected, text] of cases) {
      const { service } = setupService({
        '/v2/navitia/stop_areas/stop_area:IDFM:42587/stop_schedules': () =>
          jsonResponse({ error: { id: upstreamId, message: 'erreur navitia' } }, 400),
      });
      if (expected === 'empty') {
        const result = await service.horaires({ station: 'Châtelet', duree: 60, limite: 5 });
        expect(result.horaires).toEqual([]);
        expect(result.message).toContain(text);
      } else {
        const error = await catchAppError(
          service.horaires({ station: 'Châtelet', duree: 60, limite: 5 }),
        );
        expect(error.code).toBe(expected);
      }
    }
  });

  it('propage les autres erreurs PRIM', async () => {
    const { service } = setupService({
      '/v2/navitia/stop_areas/stop_area:IDFM:42587/stop_schedules': () =>
        jsonResponse({ error: { id: 'bad_filter' } }, 400),
    });
    const error = await catchAppError(
      service.horaires({ station: 'Châtelet', duree: 60, limite: 5 }),
    );
    expect(error.code).toBe('UPSTREAM_REJECTED');
  });
});

describe('itineraire', () => {
  it('résout les lieux (avec repli stop_areas pour les coordonnées) et normalise les itinéraires', async () => {
    const { service, fake } = setupService();
    const result = await service.itineraire({
      depart: 'Châtelet',
      arrivee: 'La Défense',
      arriverPar: false,
      limite: 3,
    });
    expect(result.depart).toMatchObject({
      requete: 'Châtelet',
      nom: 'Châtelet',
      coordonnees: { lat: 48.8585, lon: 2.347 },
    });
    expect(result.arrivee.coordonnees).toEqual({ lat: 48.8918, lon: 2.2379 });
    expect(result.heure).toBe('2026-01-15T11:00:00+01:00');
    expect(result.typeHeure).toBe('depart');
    expect(result.itineraires).toHaveLength(2);

    const first = result.itineraires[0]!;
    expect(first).toMatchObject({
      dureeMinutes: 25,
      depart: '2026-01-15T11:10:00+01:00',
      arrivee: '2026-01-15T11:35:00+01:00',
      correspondances: 0,
      statut: 'steady',
    });
    expect(first.sections.map((s) => s.type)).toEqual(['rue', 'transport_public', 'rue']);
    expect(first.sections[0]).toMatchObject({ type: 'rue', mode: 'walking', dureeMinutes: 2 });
    expect(first.sections[1]).toMatchObject({
      type: 'transport_public',
      mode: 'metro',
      de: 'Châtelet',
      vers: 'La Défense',
      ligne: { code: 'M1', nom: 'Métro 1', direction: 'La Défense', reseau: 'RATP' },
    });
    const second = result.itineraires[1]!;
    expect(second.correspondances).toBe(1);
    expect(second.sections.map((s) => s.type)).toEqual([
      'transport_public',
      'correspondance',
      'attente',
      'transport_public',
    ]);

    const journeysCall = fake.calls.find((c) => c.path === '/v2/navitia/journeys')!;
    expect(journeysCall.params.get('from')).toBe('2.347;48.8585');
    expect(journeysCall.params.get('to')).toBe('2.2379;48.8918');
    expect(journeysCall.params.get('datetime')).toBe('20260115T110000');
    expect(journeysCall.params.get('datetime_represents')).toBe('departure');
    // Repli sur le détail stop_areas car le lieu remonté n'avait pas de coordonnées.
    expect(fake.calls.some((c) => c.path === '/v2/navitia/stop_areas/stop_area:IDFM:42587')).toBe(
      true,
    );
  });

  it('gère arriverPar et une heure personnalisée, et respecte la limite', async () => {
    const { service, fake } = setupService();
    const result = await service.itineraire({
      depart: 'Tour Eiffel',
      arrivee: 'La Défense',
      heure: '2026-01-15T14:30',
      arriverPar: true,
      limite: 1,
    });
    expect(result.itineraires).toHaveLength(1);
    expect(result.typeHeure).toBe('arrivee');
    expect(result.heure).toBe('2026-01-15T14:30:00+01:00');
    expect(result.depart.nom).toBe('Tour Eiffel');
    const call = fake.calls.find((c) => c.path === '/v2/navitia/journeys')!;
    expect(call.params.get('datetime')).toBe('20260115T143000');
    expect(call.params.get('datetime_represents')).toBe('arrival');
    expect(call.params.get('from')).toBe('2.2945;48.8583');
  });

  it('convertit no_solution et une liste vide en NO_JOURNEY', async () => {
    const noSolution = setupService({
      '/v2/navitia/journeys': () =>
        jsonResponse({ error: { id: 'no_solution', message: 'pas de solution' } }, 400),
    });
    const error = await catchAppError(
      noSolution.service.itineraire({
        depart: 'Châtelet',
        arrivee: 'La Défense',
        arriverPar: false,
        limite: 3,
      }),
    );
    expect(error.code).toBe('NO_JOURNEY');
    expect(error.status).toBe(404);

    const empty = setupService({ '/v2/navitia/journeys': () => ({ journeys: [] }) });
    const emptyError = await catchAppError(
      empty.service.itineraire({
        depart: 'Châtelet',
        arrivee: 'La Défense',
        arriverPar: false,
        limite: 3,
      }),
    );
    expect(emptyError.code).toBe('NO_JOURNEY');
  });

  it('mappe date_out_of_bounds et unknown_object', async () => {
    for (const [upstreamId, code] of [
      ['date_out_of_bounds', 'VALIDATION_ERROR'],
      ['unknown_object', 'NOT_FOUND'],
    ] as const) {
      const { service } = setupService({
        '/v2/navitia/journeys': () => jsonResponse({ error: { id: upstreamId } }, 400),
      });
      const error = await catchAppError(
        service.itineraire({
          depart: 'Châtelet',
          arrivee: 'La Défense',
          arriverPar: false,
          limite: 3,
        }),
      );
      expect(error.code).toBe(code);
    }
  });

  it('renvoie NOT_FOUND si un lieu est introuvable', async () => {
    const { service } = setupService();
    const error = await catchAppError(
      service.itineraire({
        depart: 'Châtelet',
        arrivee: 'Atlantide',
        arriverPar: false,
        limite: 3,
      }),
    );
    expect(error.code).toBe('NOT_FOUND');
    expect(error.message).toContain('Atlantide');

    const poiOnly = await catchAppError(
      service.itineraire({ depart: 'Châtelet', arrivee: 'Inconnu', arriverPar: false, limite: 3 }),
    );
    expect(poiOnly.code).toBe('NOT_FOUND');
  });
});

describe('itineraire — alertes et options', () => {
  it('ajoute les perturbations des lignes utilisées à chaque itinéraire', async () => {
    const { service } = setupService();
    const result = await service.itineraire({
      depart: 'Châtelet',
      arrivee: 'La Défense',
      arriverPar: false,
      limite: 3,
    });
    expect(result.alertesIndisponibles).toBeUndefined();
    const first = result.itineraires[0]!;
    expect(first.sections[1]).toMatchObject({
      type: 'transport_public',
      ligne: { id: ids.m1, code: 'M1' },
    });
    expect(first.alertes).toEqual([
      {
        ligne: { id: ids.m1, nom: 'Métro 1', code: 'M1' },
        perturbations: [
          { id: 'd1', titre: 'Trafic perturbé sur la ligne 1', gravite: 'perturbee' },
        ],
      },
    ]);
    const second = result.itineraires[1]!;
    expect(second.alertes).toHaveLength(1);
    expect(second.alertes[0]).toMatchObject({ ligne: { id: ids.rerA, nom: 'RER A', code: 'A' } });
    expect(second.alertes[0]?.perturbations.map((p) => p.id)).toEqual(['d3']);
  });

  it('reste fonctionnel si les perturbations sont indisponibles', async () => {
    const { service } = setupService({
      '/disruptions_bulk/disruptions/v2': () => jsonResponse({}, 503),
    });
    const result = await service.itineraire({
      depart: 'Châtelet',
      arrivee: 'La Défense',
      arriverPar: false,
      limite: 3,
    });
    expect(result.itineraires).toHaveLength(2);
    expect(result.itineraires[0]?.alertes).toEqual([]);
    expect(result.alertesIndisponibles).toBe(true);
  });

  it('transmet accessible et correspondancesMax, et retire les trajets en bus avec eviterBus', async () => {
    const busJourney = {
      duration: 900,
      departure_date_time: '20260115T111000',
      arrival_date_time: '20260115T112500',
      nb_transfers: 0,
      status: 'steady',
      sections: [
        {
          type: 'public_transport',
          duration: 840,
          departure_date_time: '20260115T111000',
          arrival_date_time: '20260115T112400',
          from: { name: 'Châtelet' },
          to: { name: 'La Défense' },
          display_informations: {
            code: '38',
            name: 'Bus 38',
            direction: 'La Défense',
            physical_mode: 'Bus',
            commercial_mode: 'Bus',
          },
          links: [{ type: 'line', id: 'line:IDFM:C00038' }],
        },
      ],
    };
    const { service, fake } = setupService({
      '/v2/navitia/journeys': () => ({
        journeys: [busJourney, ...buildJourneys().journeys],
      }),
    });
    const result = await service.itineraire({
      depart: 'Châtelet',
      arrivee: 'La Défense',
      arriverPar: false,
      limite: 3,
      accessible: true,
      correspondancesMax: 1,
      eviterBus: true,
    });
    const call = fake.calls.find((c) => c.path === '/v2/navitia/journeys')!;
    expect(call.params.get('wheelchair')).toBe('true');
    expect(call.params.get('max_nb_transfers')).toBe('1');
    expect(call.params.get('count')).toBe('12');
    expect(result.itineraires).toHaveLength(2);
    expect(
      result.itineraires.some((i) => i.sections.some((s) => 'mode' in s && s.mode === 'bus')),
    ).toBe(false);
    expect(result.itineraires[1]?.alertes[0]?.ligne.id).toBe(ids.rerA);

    const plain = setupService();
    await plain.service.itineraire({
      depart: 'Châtelet',
      arrivee: 'La Défense',
      arriverPar: false,
      limite: 3,
    });
    const plainCall = plain.fake.calls.find((c) => c.path === '/v2/navitia/journeys')!;
    expect(plainCall.params.has('wheelchair')).toBe(false);
    expect(plainCall.params.has('max_nb_transfers')).toBe(false);
    expect(plainCall.params.has('count')).toBe(false);
  });

  it('briefTrajet retourne le meilleur itinéraire et ses alertes', async () => {
    const { service } = setupService();
    const result = await service.briefTrajet({ depart: 'Châtelet', arrivee: 'La Défense' });
    expect(result.itineraire.dureeMinutes).toBe(25);
    expect(result.alertes).toHaveLength(1);
    expect(result.alertes[0]?.perturbations[0]?.id).toBe('d1');
  });
});

describe('favoris domicile / travail', () => {
  const favorites = { homePlace: 'Châtelet', workPlace: 'La Défense' };

  it('résout "domicile" et "travail" dans les arrêts et les itinéraires', async () => {
    const { service } = setupService({}, { config: favorites });
    const passages = await service.prochainsPassages({ station: 'domicile', limite: 6 });
    expect(passages.arret).toEqual({ id: ids.chatelet, nom: 'Châtelet' });

    const trajet = await service.briefTrajet({ depart: 'domicile', arrivee: 'travail' });
    expect(trajet.depart.nom).toBe('Châtelet');
    expect(trajet.arrivee.nom).toBe('La Défense');
  });

  it('renvoie VALIDATION_ERROR si le favori n’est pas configuré', async () => {
    const { service } = setupService();
    const home = await catchAppError(service.prochainsPassages({ station: 'domicile', limite: 6 }));
    expect(home.code).toBe('VALIDATION_ERROR');
    expect(home.message).toContain('HOME_PLACE');

    const work = await catchAppError(
      service.briefTrajet({ depart: 'Châtelet', arrivee: 'travail' }),
    );
    expect(work.code).toBe('VALIDATION_ERROR');
    expect(work.message).toContain('WORK_PLACE');
  });
});

describe('derniersDeparts', () => {
  it('retourne le dernier départ par ligne et direction, du plus tard au plus tôt', async () => {
    const { service, fake } = setupService();
    const result = await service.derniersDeparts({
      station: 'Châtelet',
      ligne: 'M1',
      date: '2026-01-15T11:00:01',
      limite: 15,
    });
    expect(result.debut).toBe('2026-01-15T11:00:01+01:00');
    expect(result.fin).toBe('2026-01-15T19:00:01+01:00');
    expect(result.derniersDeparts.map((d) => [d.direction, d.heure])).toEqual([
      ['La Défense', '2026-01-15T11:09:00+01:00'],
      ['Château de Vincennes', '2026-01-15T11:07:00+01:00'],
    ]);
    const call = fake.calls.find((c) => c.path.endsWith('/stop_schedules'))!;
    expect(call.params.get('duration')).toBe('28800');
    expect(call.params.get('items_per_schedule')).toBe('300');
  });

  it('sans ligne : une entrée par ligne et direction, filtre direction, temps réel remonté', async () => {
    const { service } = setupService();
    const all = await service.derniersDeparts({
      station: 'Châtelet',
      date: '2026-01-15T11:00:01',
      limite: 50,
    });
    expect(all.derniersDeparts).toHaveLength(4);
    const rerB = all.derniersDeparts.find((d) => d.ligne.code === 'B')!;
    expect(rerB.heure).toBe('2026-01-15T11:04:00+01:00');
    expect(rerB.heureTheorique).toBe('2026-01-15T11:03:00+01:00');
    expect(rerB.tempsReel).toBe(true);

    const direction = await service.derniersDeparts({
      station: 'Châtelet',
      direction: 'vincennes',
      date: '2026-01-15T11:00:01',
      limite: 50,
    });
    expect(direction.derniersDeparts.map((d) => d.direction)).toEqual(['Château de Vincennes']);
  });

  it('par défaut, cherche à partir de 20:00 heure de Paris (ou maintenant si plus tard)', async () => {
    const { service } = setupService();
    const early = await service.derniersDeparts({ station: 'Châtelet', limite: 15 });
    expect(early.debut).toBe('2026-01-15T20:00:00+01:00');
    expect(early.fin).toBe('2026-01-16T04:00:00+01:00');
    expect(early.derniersDeparts).toEqual([]);
    expect(early.message).toContain('Aucun dernier départ');

    const late = setupService({}, { now: new Date('2026-01-15T20:30:00Z') });
    const evening = await late.service.derniersDeparts({ station: 'Châtelet', limite: 15 });
    expect(evening.debut).toBe('2026-01-15T21:30:00+01:00');
    // Plafonné à 05:00 pour ne pas renvoyer les premiers trains du lendemain.
    expect(evening.fin).toBe('2026-01-16T05:00:00+01:00');
  });

  it('refuse une date passée et gère les erreurs Navitia', async () => {
    const { service } = setupService();
    const error = await catchAppError(
      service.derniersDeparts({ station: 'Châtelet', date: '2026-01-14', limite: 15 }),
    );
    expect(error.code).toBe('VALIDATION_ERROR');

    const noDeparture = setupService({
      '/v2/navitia/stop_areas/stop_area:IDFM:42587/stop_schedules': () =>
        jsonResponse({ error: { id: 'no_departure_this_day' } }, 400),
    });
    const result = await noDeparture.service.derniersDeparts({
      station: 'Châtelet',
      date: '2026-01-15T11:00:01',
      limite: 15,
    });
    expect(result.derniersDeparts).toEqual([]);
    expect(result.message).toContain('no_departure_this_day');
  });
});

describe('arretsLigne', () => {
  it('retourne les arrêts desservis, triés par nom et avec coordonnées', async () => {
    const { service, fake } = setupService();
    const result = await service.arretsLigne({ ligne: 'M1' });
    expect(result.ligne.id).toBe(ids.m1);
    expect(result.arrets).toEqual([
      {
        id: 'stop_area:IDFM:71348',
        nom: 'Argentine',
        coordonnees: { lat: 48.875613, lon: 2.289402 },
      },
      { id: 'stop_area:IDFM:22087', nom: 'Châtelet', coordonnees: { lat: 48.859, lon: 2.348 } },
    ]);
    const call = fake.calls.find((c) => c.path.includes('/lines/'))!;
    expect(call.path).toBe('/v2/navitia/lines/line:IDFM:C01371/stop_areas');
    expect(call.params.get('count')).toBe('1000');
  });

  it('mappe unknown_object en NOT_FOUND et gère les coordonnées absentes', async () => {
    const unknown = setupService({
      '/v2/navitia/lines/line:IDFM:C01371/stop_areas': () =>
        jsonResponse({ error: { id: 'unknown_object' } }, 404),
    });
    const error = await catchAppError(unknown.service.arretsLigne({ ligne: 'M1' }));
    expect(error.code).toBe('NOT_FOUND');

    const noCoord = setupService({
      '/v2/navitia/lines/line:IDFM:C01371/stop_areas': () => ({
        stop_areas: [{ id: 'stop_area:IDFM:1', label: 'Sans nom' }],
      }),
    });
    const result = await noCoord.service.arretsLigne({ ligne: 'M1' });
    expect(result.arrets).toEqual([{ id: 'stop_area:IDFM:1', nom: 'Sans nom', coordonnees: null }]);
  });
});

describe('departsProches', () => {
  const byMonitoringRef = (url: URL) => {
    const ref = url.searchParams.get('MonitoringRef') ?? '';
    if (ref.includes('42587')) {
      return stopMonitoringResponse([
        stopVisit({
          lineCode: 'C01371',
          lineName: 'M1',
          direction: 'La Défense',
          aimed: '2026-01-15T10:03:00Z',
          expected: '2026-01-15T10:05:00Z',
          status: 'delayed',
        }),
      ]);
    }
    return stopMonitoringResponse([
      stopVisit({
        lineCode: 'C01742',
        lineName: 'A',
        direction: 'Saint-Germain-en-Laye',
        aimed: '2026-01-15T10:02:00Z',
        status: 'onTime',
      }),
      stopVisit({
        lineCode: 'C01371',
        lineName: 'M1',
        direction: 'Château de Vincennes',
        aimed: '2026-01-15T10:07:00Z',
        status: 'onTime',
      }),
    ]);
  };

  it('trouve les arrêts proches, interroge le temps réel et fusionne les passages triés', async () => {
    const { service, fake } = setupService({ '/stop-monitoring': byMonitoringRef });
    const result = await service.departsProches({
      lat: 48.8584,
      lon: 2.347,
      rayon: 400,
      limite: 8,
    });
    expect(result.arrets).toHaveLength(2);
    expect(result.arrets[0]).toMatchObject({ id: 'stop_area:IDFM:42587', nom: 'Châtelet' });
    expect(result.arrets[0]!.distanceMetres).toBeLessThan(result.arrets[1]!.distanceMetres);
    expect(result.passages.map((p) => `${p.arret.nom}|${p.direction}|${p.heurePrevue}`)).toEqual([
      'Châtelet - Les Halles|Saint-Germain-en-Laye|2026-01-15T11:02:00+01:00',
      'Châtelet|La Défense|2026-01-15T11:05:00+01:00',
      'Châtelet - Les Halles|Château de Vincennes|2026-01-15T11:07:00+01:00',
    ]);
    const ods = fake.calls.find((c) => c.path === '/ods/arrets')!;
    expect(ods.params.get('where')).toBe(
      "within_distance(arrgeopoint,geom'POINT(2.347 48.8584)',400m)",
    );
    expect(ods.params.get('limit')).toBe('100');
    const siri = fake.calls.filter((c) => c.path === '/stop-monitoring');
    expect(siri.map((c) => c.params.get('MonitoringRef')).sort()).toEqual([
      'STIF:StopArea:SP:42587:',
      'STIF:StopArea:SP:99999:',
    ]);
    expect(siri.every((c) => !c.params.has('LineRef'))).toBe(true);
  });

  it('filtre sur une ligne et transmet LineRef à SIRI', async () => {
    const { service, fake } = setupService({ '/stop-monitoring': byMonitoringRef });
    const result = await service.departsProches({
      lat: 48.8584,
      lon: 2.347,
      rayon: 400,
      ligne: 'M1',
      limite: 8,
    });
    expect(result.ligne?.id).toBe(ids.m1);
    expect(result.passages.map((p) => `${p.arret.nom}|${p.direction}`)).toEqual([
      'Châtelet|La Défense',
      'Châtelet - Les Halles|Château de Vincennes',
    ]);
    const siri = fake.calls.filter((c) => c.path === '/stop-monitoring');
    expect(siri.every((c) => c.params.get('LineRef') === 'STIF:Line::C01371:')).toBe(true);
  });

  it('respecte la limite, gère l’absence d’arrêt et un arrêt SIRI en échec', async () => {
    const { service } = setupService({ '/stop-monitoring': byMonitoringRef });
    const limited = await service.departsProches({
      lat: 48.8584,
      lon: 2.347,
      rayon: 400,
      limite: 1,
    });
    expect(limited.passages).toHaveLength(1);

    const none = setupService({ '/ods/arrets': () => ({ results: [] }) });
    const empty = await none.service.departsProches({
      lat: 48.8584,
      lon: 2.347,
      rayon: 200,
      limite: 5,
    });
    expect(empty.arrets).toEqual([]);
    expect(empty.passages).toEqual([]);
    expect(empty.message).toContain('Aucun arrêt');

    const partial = setupService({
      '/stop-monitoring': (url) => {
        if ((url.searchParams.get('MonitoringRef') ?? '').includes('99999')) {
          return jsonResponse({ error: { id: 'boom' } }, 503);
        }
        return byMonitoringRef(url);
      },
    });
    const half = await partial.service.departsProches({
      lat: 48.8584,
      lon: 2.347,
      rayon: 400,
      limite: 8,
    });
    expect(half.arrets).toHaveLength(2);
    expect(half.passages).toHaveLength(1);
    expect(half.passages[0]?.arret.nom).toBe('Châtelet');
  });

  it('mappe une panne du référentiel ouvert en UPSTREAM_UNAVAILABLE', async () => {
    const { service } = setupService({ '/ods/arrets': () => jsonResponse({}, 503) });
    const error = await catchAppError(
      service.departsProches({ lat: 48.8584, lon: 2.347, rayon: 400, limite: 8 }),
    );
    expect(error.code).toBe('UPSTREAM_UNAVAILABLE');
  });
});

describe('velibProches', () => {
  it('retourne les stations proches triées par distance avec leur disponibilité', async () => {
    const { service, fake } = setupService();
    const result = await service.velibProches({
      lat: 48.8584,
      lon: 2.347,
      rayon: 300,
      besoin: 'tous',
      limite: 8,
    });
    // Station fermée ignorée, stations de La Défense hors rayon.
    expect(result.stations.map((s) => s.nom)).toEqual(['Station vide', 'Halles - Bourdonnais']);
    const halles = result.stations.find((s) => s.id === '1021')!;
    expect(halles).toMatchObject({
      velosDisponibles: 18,
      velosMecaniques: 15,
      velosElectriques: 3,
      bornesDisponibles: 1,
      capacite: 20,
      locationPossible: true,
      retourPossible: true,
      derniereMaj: '2026-01-15T10:59:00+01:00',
    });
    expect(result.stations[0]).toMatchObject({
      id: '3003',
      velosDisponibles: 0,
      bornesDisponibles: 20,
      locationPossible: false,
      retourPossible: true,
    });
    expect(result.stations[0]!.distanceMetres).toBeLessThan(halles.distanceMetres);
    const call = fake.calls.find((c) => c.path === '/ods/velib')!;
    expect(call.params.get('where')).toBe(
      "within_distance(coordonnees_geo,geom'POINT(2.347 48.8584)',300m)",
    );
  });

  it('filtre selon le besoin (velos / bornes), la limite, et gère une liste vide', async () => {
    const { service } = setupService();
    const velos = await service.velibProches({
      lat: 48.8584,
      lon: 2.347,
      rayon: 300,
      besoin: 'velos',
      limite: 8,
    });
    expect(velos.stations.map((s) => s.nom)).toEqual(['Halles - Bourdonnais']);

    const bornes = await service.velibProches({
      lat: 48.8584,
      lon: 2.347,
      rayon: 300,
      besoin: 'bornes',
      limite: 1,
    });
    expect(bornes.stations.map((s) => s.nom)).toEqual(['Station vide']);

    const none = setupService({ '/ods/velib': () => ({ results: [] }) });
    const empty = await none.service.velibProches({
      lat: 48.8584,
      lon: 2.347,
      rayon: 200,
      besoin: 'tous',
      limite: 8,
    });
    expect(empty.stations).toEqual([]);
    expect(empty.message).toContain('Aucune station');
  });

  it('mappe une panne du référentiel Vélib’ en UPSTREAM_UNAVAILABLE', async () => {
    const { service } = setupService({ '/ods/velib': () => jsonResponse({}, 503) });
    const error = await catchAppError(
      service.velibProches({ lat: 48.8584, lon: 2.347, rayon: 300, besoin: 'tous', limite: 8 }),
    );
    expect(error.code).toBe('UPSTREAM_UNAVAILABLE');
  });
});

describe('itineraire avec velib=true', () => {
  it('ajoute une option Vélib (stations départ/arrivée + estimation) sans changer les itinéraires', async () => {
    const { service, fake } = setupService();
    const result = await service.itineraire({
      depart: 'Châtelet',
      arrivee: 'La Défense',
      arriverPar: false,
      limite: 3,
      velib: true,
    });
    expect(result.itineraires).toHaveLength(2);
    expect(result.velib).toMatchObject({
      disponible: true,
      stationDepart: { id: '1021', nom: 'Halles - Bourdonnais', velosDisponibles: 18 },
      stationArrivee: { id: '2002', nom: 'La Défense - Grande Arche', bornesDisponibles: 8 },
    });
    if (result.velib?.disponible) {
      expect(result.velib.dureeEstimeeMinutes).toBe(
        result.velib.marcheMinutes + result.velib.veloMinutes,
      );
      expect(result.velib.marcheMinutes).toBe(
        result.velib.stationDepart.marcheMinutes + result.velib.stationArrivee.marcheMinutes,
      );
      expect(result.velib.distanceVeloMetres).toBeGreaterThan(0);
    }

    const odsCalls = fake.calls.filter((c) => c.path === '/ods/velib');
    expect(odsCalls).toHaveLength(2);
    expect(odsCalls.map((c) => c.params.get('where')).sort()).toEqual([
      "within_distance(coordonnees_geo,geom'POINT(2.2379 48.8918)',800m)",
      "within_distance(coordonnees_geo,geom'POINT(2.347 48.8585)',800m)",
    ]);

    const plain = setupService();
    const withoutVelib = await plain.service.itineraire({
      depart: 'Châtelet',
      arrivee: 'La Défense',
      arriverPar: false,
      limite: 3,
    });
    expect(withoutVelib.velib).toBeUndefined();
    expect(plain.fake.calls.some((c) => c.path === '/ods/velib')).toBe(false);
  });

  it('signale une option indisponible si aucune station ou si le référentiel tombe (sans casser le trajet)', async () => {
    const noStation = setupService({ '/ods/velib': () => ({ results: [] }) });
    const none = await noStation.service.itineraire({
      depart: 'Châtelet',
      arrivee: 'La Défense',
      arriverPar: false,
      limite: 3,
      velib: true,
    });
    expect(none.itineraires).toHaveLength(2);
    expect(none.velib).toMatchObject({ disponible: false });
    expect(none.velib && 'message' in none.velib ? none.velib.message : '').toContain(
      'Aucune station',
    );

    const down = setupService({ '/ods/velib': () => jsonResponse({}, 503) });
    const unavailable = await down.service.itineraire({
      depart: 'Châtelet',
      arrivee: 'La Défense',
      arriverPar: false,
      limite: 3,
      velib: true,
    });
    expect(unavailable.itineraires).toHaveLength(2);
    expect(unavailable.velib).toMatchObject({
      disponible: false,
      message: expect.stringContaining('indisponibles'),
    });

    const brief = await down.service.briefTrajet({
      depart: 'Châtelet',
      arrivee: 'La Défense',
      velib: true,
    });
    expect(brief.velib).toMatchObject({ disponible: false });
  });
});
