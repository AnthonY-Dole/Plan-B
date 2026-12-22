import { normalizeText } from '../../src/lib/time.js';
import type { PrimHandler } from './fake-prim.js';

/** Instant de référence des tests : 11:00 à Paris (10:00 UTC) le 15 janvier 2026. */
export const NOW = new Date('2026-01-15T10:00:00Z');

export const ids = {
  chatelet: 'stop_area:IDFM:42587',
  laDefense: 'stop_area:IDFM:12345',
  m1: 'line:IDFM:C01371',
  rerA: 'line:IDFM:C01742',
  rerB: 'line:IDFM:C01743',
  t3a: 'line:IDFM:C02304',
  transilienN: 'line:IDFM:C00010',
  bus1: 'line:IDFM:C99999',
} as const;

export function stopAreaPlace(
  id: string,
  name: string,
  coord: { lat: number; lon: number } | null = { lat: 48.8585, lon: 2.347 },
) {
  return {
    id,
    name,
    quality: 90,
    embedded_type: 'stop_area',
    stop_area: { id, name, label: `${name} (Paris)`, coord },
  };
}

export function ptLine(id: string, name: string, code: string, modeName: string) {
  return {
    id,
    name,
    embedded_type: 'line',
    line: {
      id,
      name,
      code,
      physical_modes: [{ id: `physical_mode:${modeName}`, name: modeName }],
      commercial_mode: { id: `commercial_mode:${modeName}`, name: modeName },
    },
  };
}

export function buildLines() {
  return [
    ptLine(ids.bus1, 'Bus 1', '1', 'Bus'),
    ptLine(ids.m1, 'Métro 1', 'M1', 'Métro'),
    ptLine(ids.rerA, 'RER A', 'A', 'RER'),
    ptLine(ids.rerB, 'RER B', 'B', 'RER'),
    ptLine(ids.t3a, 'Tramway T3a', 'T3a', 'Tramway'),
    ptLine(ids.transilienN, 'Transilien N', 'N', 'Train'),
  ];
}

type FakePlace = {
  id: string;
  name: string;
  quality?: number;
  embedded_type: string;
  [key: string]: unknown;
};

export function buildPlaces(): Record<string, FakePlace[]> {
  return {
    chatelet: [
      { id: 'admin:11', name: 'Île-de-France', embedded_type: 'administrative_region' },
      stopAreaPlace(ids.chatelet, 'Châtelet', null),
      {
        id: 'stop_point:IDFM:22001',
        name: 'Châtelet - Quai 1',
        quality: 70,
        embedded_type: 'stop_point',
        stop_point: {
          id: 'stop_point:IDFM:22001',
          name: 'Châtelet - Quai 1',
          label: 'Châtelet - Quai 1',
          coord: { lat: 48.8585, lon: 2.347 },
        },
      },
      {
        id: 'address:1',
        name: 'Rue de Châtelet',
        quality: 60,
        embedded_type: 'address',
        address: {
          id: 'address:1',
          name: 'Rue de Châtelet',
          label: 'Rue de Châtelet, Paris',
          coord: { lat: 48.858, lon: 2.346 },
        },
      },
    ],
    'la defense': [stopAreaPlace(ids.laDefense, 'La Défense', { lat: 48.8918, lon: 2.2379 })],
    'tour eiffel': [
      {
        id: 'poi:1',
        name: 'Tour Eiffel',
        quality: 80,
        embedded_type: 'poi',
        poi: {
          id: 'poi:1',
          name: 'Tour Eiffel',
          label: 'Tour Eiffel',
          coord: { lat: 48.8583, lon: 2.2945 },
        },
      },
    ],
  };
}

export function placesHandler(): PrimHandler {
  const places = buildPlaces();
  return (url) => {
    const q = normalizeText(url.searchParams.get('q') ?? '');
    const types = url.searchParams.getAll('type[]');
    let list: FakePlace[] = places[q] ?? [];
    if (types.length > 0) list = list.filter((place) => types.includes(place.embedded_type));
    return { places: list };
  };
}

export function stopVisit(options: {
  lineCode: string;
  lineName: string;
  direction: string;
  aimed: string;
  expected?: string;
  status?: string;
  platform?: string;
}) {
  return {
    LineRef: { value: `STIF:Line::${options.lineCode}:` },
    PublishedLineName: { value: options.lineName },
    // La réponse PRIM réelle encapsule ces champs dans des tableaux d'objets { value }.
    DirectionName: [{ value: options.direction }],
    DestinationDisplay: [{ value: options.direction }],
    VehicleJourneyName: [],
    MonitoredCall: {
      StopPointRef: { value: 'STIF:StopPoint:Q:22001:' },
      StopPointName: [{ value: 'Châtelet' }],
      DestinationDisplay: [{ value: options.direction }],
      AimedDepartureTime: options.aimed,
      ExpectedDepartureTime: options.expected ?? options.aimed,
      DepartureStatus: options.status,
      DeparturePlatformName: { value: options.platform ?? '1' },
    },
  };
}

export function buildVisits() {
  return [
    stopVisit({
      lineCode: 'C01371',
      lineName: 'M1',
      direction: 'La Défense',
      aimed: '2026-01-15T10:03:00Z',
      expected: '2026-01-15T10:05:00Z',
      status: 'delayed',
      platform: '1',
    }),
    stopVisit({
      lineCode: 'C01371',
      lineName: 'M1',
      direction: 'Château de Vincennes',
      aimed: '2026-01-15T10:07:00Z',
      status: 'onTime',
      platform: '2',
    }),
    stopVisit({
      lineCode: 'C01742',
      lineName: 'A',
      direction: 'Saint-Germain-en-Laye',
      aimed: '2026-01-15T10:02:00Z',
      status: 'onTime',
      platform: '3',
    }),
    stopVisit({
      lineCode: 'C01743',
      lineName: 'B',
      direction: 'Robinson',
      aimed: '2026-01-15T10:04:00Z',
      status: 'cancelled',
      platform: '4',
    }),
  ];
}

export function stopMonitoringResponse(visits: unknown[] = buildVisits()) {
  return {
    Siri: {
      ServiceDelivery: {
        StopMonitoringDelivery: [
          {
            MonitoredStopVisit: visits.map((visit) => ({ MonitoredVehicleJourney: visit })),
          },
        ],
      },
    },
  };
}

export function buildDisruptions() {
  return {
    disruptions: [
      {
        id: 'd1',
        title: 'Trafic perturbé sur la ligne 1',
        message: 'Incident à Châtelet, temps d’attente allongés.',
        severity: 'PERTURBEE',
        cause: 'incident',
        applicationPeriods: { begin: '20260115T050000', end: '20260115T120000' },
        lastUpdate: '20260115T090000',
      },
      {
        id: 'd2',
        title: 'Fermeture RER B',
        message: 'Travaux de nuit.',
        severity: 'BLOQUANTE',
        applicationPeriods: [
          { begin: '20260115T050000', end: '20260115T120000' },
          { begin: '20260116T050000', end: '20260116T120000' },
        ],
        lastUpdate: '20260114T180000',
      },
      {
        id: 'd3',
        title: 'Information RER A',
        message: 'Trains plus longs.',
        severity: 'INFORMATION',
        applicationPeriods: { begin: '20260115T050000' },
        lastUpdate: '20260115T080000',
      },
      {
        id: 'd4',
        title: 'Travaux bus 38',
        message: 'Arrêt déplacé.',
        severity: 'PERTURBEE',
        applicationPeriods: { begin: '20260115T050000' },
        lastUpdate: '20260115T080000',
      },
      {
        id: 'd5',
        title: 'Information réseau',
        message: 'Vigilance pickpockets.',
        severity: 'INFORMATION',
        lastUpdate: '20260115T080000',
      },
    ],
    lines: [
      {
        id: ids.m1,
        name: 'Métro 1',
        shortName: 'M1',
        mode: 'Metro',
        networkId: 'reseau:IDFM:1',
        impactedObjects: [{ type: 'line', id: ids.m1, name: 'Métro 1', disruptionIds: ['d1'] }],
      },
      {
        id: ids.rerA,
        name: 'RER A',
        shortName: 'A',
        mode: 'RapidTransit',
        networkId: 'reseau:IDFM:2',
        impactedObjects: [{ type: 'line', id: ids.rerA, name: 'RER A', disruptionIds: ['d3'] }],
      },
      {
        id: ids.rerB,
        name: 'RER B',
        shortName: 'B',
        mode: 'RapidTransit',
        networkId: 'reseau:IDFM:2',
        impactedObjects: [{ type: 'line', id: ids.rerB, name: 'RER B', disruptionIds: ['d2'] }],
      },
      {
        id: 'line:IDFM:C00038',
        name: 'Bus 38',
        shortName: '38',
        mode: 'Bus',
        networkId: 'reseau:IDFM:3',
        impactedObjects: [{ type: 'line', id: 'line:IDFM:C00038', disruptionIds: ['d4'] }],
      },
    ],
  };
}

export function buildStopSchedules() {
  return {
    stop_schedules: [
      {
        display_informations: {
          code: 'M1',
          name: 'Métro 1',
          label: 'Métro 1',
          direction: 'La Défense',
          physical_mode: 'Métro',
          network: 'RATP',
        },
        route: { line: { id: ids.m1, code: 'M1', name: 'Métro 1' } },
        date_times: [
          {
            date_time: '20260115T110200',
            base_date_time: '20260115T110200',
            data_freshness: 'base_schedule',
          },
          {
            date_time: '20260115T110500',
            base_date_time: '20260115T110500',
            data_freshness: 'base_schedule',
          },
          {
            date_time: '20260115T110900',
            base_date_time: '20260115T110900',
            data_freshness: 'base_schedule',
          },
        ],
      },
      {
        display_informations: {
          code: 'M1',
          name: 'Métro 1',
          label: 'Métro 1',
          direction: 'Château de Vincennes',
          physical_mode: 'Métro',
          network: 'RATP',
        },
        route: { line: { id: ids.m1, code: 'M1', name: 'Métro 1' } },
        date_times: [
          {
            date_time: '20260115T110300',
            base_date_time: '20260115T110300',
            data_freshness: 'base_schedule',
          },
          {
            date_time: '20260115T110700',
            base_date_time: '20260115T110700',
            data_freshness: 'base_schedule',
          },
        ],
      },
      {
        display_informations: {
          code: 'A',
          name: 'RER A',
          label: 'RER A',
          direction: 'Saint-Germain-en-Laye',
          physical_mode: 'RapidTransit',
          network: 'RATP',
        },
        route: { line: { id: ids.rerA, code: 'A', name: 'RER A' } },
        date_times: [
          {
            date_time: '20260115T110100',
            base_date_time: '20260115T110100',
            data_freshness: 'base_schedule',
          },
          {
            date_time: '20260115T110600',
            base_date_time: '20260115T110600',
            data_freshness: 'base_schedule',
          },
        ],
      },
      {
        display_informations: {
          code: 'B',
          name: 'RER B',
          label: 'RER B',
          direction: 'Aéroport Charles de Gaulle 2',
          physical_mode: 'RapidTransit',
          network: 'RATP',
        },
        route: { line: { id: ids.rerB, code: 'B', name: 'RER B' } },
        date_times: [
          {
            date_time: '20260115T110400',
            base_date_time: '20260115T110300',
            data_freshness: 'realtime',
          },
        ],
      },
    ],
  };
}

export function buildJourneys() {
  return {
    journeys: [
      {
        duration: 1500,
        departure_date_time: '20260115T111000',
        arrival_date_time: '20260115T113500',
        nb_transfers: 0,
        status: 'steady',
        sections: [
          {
            type: 'street_network',
            duration: 120,
            mode: 'walking',
            departure_date_time: '20260115T111000',
            arrival_date_time: '20260115T111200',
            from: { name: 'Rue de Rivoli' },
            to: { name: 'Châtelet' },
          },
          {
            type: 'public_transport',
            duration: 1320,
            departure_date_time: '20260115T111200',
            arrival_date_time: '20260115T113400',
            from: { name: 'Châtelet' },
            to: { name: 'La Défense' },
            display_informations: {
              code: 'M1',
              name: 'Métro 1',
              direction: 'La Défense',
              network: 'RATP',
              physical_mode: 'Métro',
            },
            links: [{ type: 'line', id: ids.m1 }],
          },
          {
            type: 'street_network',
            duration: 60,
            mode: 'walking',
            departure_date_time: '20260115T113400',
            arrival_date_time: '20260115T113500',
            from: { name: 'La Défense' },
            to: { name: 'La Défense' },
          },
        ],
      },
      {
        duration: 2100,
        departure_date_time: '20260115T111500',
        arrival_date_time: '20260115T115000',
        nb_transfers: 1,
        status: 'steady',
        sections: [
          {
            type: 'public_transport',
            duration: 600,
            departure_date_time: '20260115T111500',
            arrival_date_time: '20260115T112500',
            from: { name: 'Châtelet' },
            to: { name: 'Châtelet - Les Halles' },
            display_informations: {
              code: 'A',
              name: 'RER A',
              direction: 'Saint-Germain-en-Laye',
              network: 'RATP',
              physical_mode: 'RapidTransit',
            },
            links: [{ type: 'line', id: ids.rerA }],
          },
          {
            type: 'transfer',
            duration: 180,
            departure_date_time: '20260115T112500',
            arrival_date_time: '20260115T112800',
          },
          {
            type: 'waiting',
            duration: 120,
            departure_date_time: '20260115T112800',
            arrival_date_time: '20260115T113000',
          },
          {
            type: 'public_transport',
            duration: 1200,
            departure_date_time: '20260115T113000',
            arrival_date_time: '20260115T115000',
            from: { name: 'Châtelet - Les Halles' },
            to: { name: 'La Défense' },
            display_informations: {
              code: 'A',
              name: 'RER A',
              direction: 'La Défense',
              network: 'RATP',
              physical_mode: 'RapidTransit',
            },
            links: [{ type: 'line', id: ids.rerA }],
          },
        ],
      },
    ],
  };
}

/** Stations Vélib' synthétiques (autour de Châtelet et de La Défense). */
export function buildVelibStations() {
  return {
    results: [
      {
        stationcode: '1021',
        name: 'Halles - Bourdonnais',
        is_installed: 'OUI',
        capacity: 20,
        numdocksavailable: 1,
        numbikesavailable: 18,
        mechanical: 15,
        ebike: 3,
        is_renting: 'OUI',
        is_returning: 'OUI',
        duedate: '2026-01-15T09:59:00Z',
        coordonnees_geo: { lon: 2.346, lat: 48.8604 },
      },
      {
        stationcode: '3003',
        name: 'Station vide',
        is_installed: 'OUI',
        capacity: 20,
        numdocksavailable: 20,
        numbikesavailable: 0,
        mechanical: 0,
        ebike: 0,
        is_renting: 'OUI',
        is_returning: 'OUI',
        duedate: '2026-01-15T09:59:10Z',
        coordonnees_geo: { lon: 2.3475, lat: 48.8582 },
      },
      {
        stationcode: '4004',
        name: 'Station fermée',
        is_installed: 'NON',
        capacity: 20,
        numdocksavailable: 0,
        numbikesavailable: 0,
        mechanical: 0,
        ebike: 0,
        is_renting: 'NON',
        is_returning: 'NON',
        duedate: '2026-01-15T09:58:00Z',
        coordonnees_geo: { lon: 2.3472, lat: 48.8586 },
      },
      {
        stationcode: '2002',
        name: 'La Défense - Grande Arche',
        is_installed: 'OUI',
        capacity: 30,
        numdocksavailable: 8,
        numbikesavailable: 3,
        mechanical: 2,
        ebike: 1,
        is_renting: 'OUI',
        is_returning: 'OUI',
        duedate: '2026-01-15T09:59:30Z',
        coordonnees_geo: { lon: 2.2365, lat: 48.8925 },
      },
      {
        stationcode: '5005',
        name: 'La Défense - Station pleine',
        is_installed: 'OUI',
        capacity: 20,
        numdocksavailable: 0,
        numbikesavailable: 20,
        mechanical: 20,
        ebike: 0,
        is_renting: 'OUI',
        is_returning: 'OUI',
        duedate: '2026-01-15T09:59:40Z',
        coordonnees_geo: { lon: 2.2382, lat: 48.8915 },
      },
    ],
  };
}

/** Handlers PRIM par défaut couvrant les 3 API, surchargeables par clé. */
export function standardHandlers(
  overrides: Record<string, PrimHandler> = {},
): Record<string, PrimHandler> {
  return {
    '/v2/navitia/pt_objects': (url) => {
      // Reproduit le filtrage texte de l'API : seules les lignes contenant q sont renvoyées.
      const q = normalizeText(url.searchParams.get('q') ?? '');
      const ptObjects = buildLines().filter((item) => {
        const haystack = normalizeText(`${item.name} ${item.line.code ?? ''}`);
        return q.length === 0 || haystack.includes(q);
      });
      return { pt_objects: ptObjects };
    },
    '/v2/navitia/places': placesHandler(),
    '/v2/navitia/stop_areas/stop_area:IDFM:42587': () => ({
      stop_areas: [
        {
          id: ids.chatelet,
          name: 'Châtelet',
          coord: { lat: '48.8585', lon: '2.3470' },
        },
      ],
    }),
    '/v2/navitia/stop_areas/stop_area:IDFM:42587/stop_schedules': () => buildStopSchedules(),
    '/v2/navitia/lines/line:IDFM:C01371/stop_areas': () => ({
      stop_areas: [
        {
          id: 'stop_area:IDFM:71348',
          name: 'Argentine',
          coord: { lat: '48.875613', lon: '2.289402' },
        },
        {
          id: 'stop_area:IDFM:22087',
          name: 'Châtelet',
          coord: { lat: '48.859', lon: '2.348' },
        },
      ],
    }),
    '/ods/arrets': () => ({
      results: [
        {
          arrid: '492289',
          arrname: 'Châtelet',
          arrtype: 'bus',
          zdaid: '42587',
          arrgeopoint: { lat: 48.8585, lon: 2.347 },
        },
        {
          arrid: '493026',
          arrname: 'Châtelet',
          arrtype: 'bus',
          zdaid: '42587',
          arrgeopoint: { lat: 48.8589, lon: 2.347 },
        },
        {
          arrid: '22087',
          arrname: 'Châtelet - Les Halles',
          arrtype: 'metro',
          zdaid: '99999',
          arrgeopoint: { lat: 48.861, lon: 2.347 },
        },
      ],
    }),
    '/ods/velib': () => buildVelibStations(),
    '/v2/navitia/journeys': () => buildJourneys(),
    '/stop-monitoring': () => stopMonitoringResponse(),
    '/disruptions_bulk/disruptions/v2': () => buildDisruptions(),
    ...overrides,
  };
}
