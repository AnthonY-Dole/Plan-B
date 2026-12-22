import type { ZodType } from 'zod';
import { AppError } from '../lib/errors.js';
import type { Logger } from '../lib/logger.js';
import {
  fromNavitiaDateTime,
  normalizeText,
  parisParts,
  parseUserDateTime,
  toNavitiaDateTime,
  toParisIso,
} from '../lib/time.js';
import type { PrimClient, QueryValue } from '../prim/client.js';
import {
  coordSchema,
  disruptionsResponseSchema,
  journeysResponseSchema,
  monitoredVisits,
  nearbyStopsResponseSchema,
  placesResponseSchema,
  ptObjectsResponseSchema,
  siriText,
  stopAreaResponseSchema,
  stopAreasResponseSchema,
  stopMonitoringResponseSchema,
  stopSchedulesResponseSchema,
  type DisruptionsResponse,
  type Journey,
  type JourneySection,
  type MonitoredVehicleJourney,
  type StopSchedule,
  velibStationsResponseSchema,
} from '../prim/schemas.js';
import type {
  ArretsLigneInput,
  BriefTrajetInput,
  DepartsProchesInput,
  DerniersDepartsInput,
  EtatLigneInput,
  EtatTraficInput,
  HorairesInput,
  ItineraireInput,
  ProchainsPassagesInput,
  RechercherLieuInput,
  VelibProchesInput,
} from '../schemas/transport.js';

const OPEN_DATA_STOPS_URL =
  'https://data.iledefrance-mobilites.fr/api/explore/v2.1/catalog/datasets/arrets/records';
const VELIB_STATIONS_URL =
  'https://opendata.paris.fr/api/explore/v2.1/catalog/datasets/velib-disponibilite-en-temps-reel/records';
const NEARBY_STOP_AREAS = 3;
// Estimation de trajet Vélib' : distance à vol d'oiseau majorée de 25 %, marche 4,8 km/h, vélo 15 km/h.
const WALK_FACTOR = 1.25;
const WALK_METRES_PER_MINUTE = 80;
const BIKE_FACTOR = 1.25;
const BIKE_METRES_PER_MINUTE = 250;
const VELIB_SEARCH_RADIUS_M = 800;

export type PassageStatus = 'a_l_heure' | 'retarde' | 'en_avance' | 'supprime' | 'inconnu';

export interface Passage {
  ligne: { id: string | null; code: string | null; nom: string | null };
  direction: string | null;
  destination: string | null;
  heureTheorique: string | null;
  heurePrevue: string | null;
  retardMinutes: number | null;
  statut: PassageStatus;
  statutSource: string | null;
  quai: string | null;
  dansMinutes: number;
}

interface PassageMeta extends Passage {
  _sort: number;
  _directionText: string;
}

export type TransportMode = 'metro' | 'rer' | 'transilien' | 'tram' | 'bus' | 'autre';
export type Gravity = 'bloquee' | 'perturbee' | 'information';

export interface Coordinates {
  lat: number;
  lon: number;
}

export interface ResolvedLine {
  id: string;
  nom: string;
  code: string | null;
  mode: TransportMode;
}

export interface ResolvedStopArea {
  id: string;
  nom: string;
  coord?: Coordinates;
}

export interface ResolvedPlace {
  id: string;
  nom: string;
  coord: Coordinates;
}

interface NormalizedPeriod {
  debut: string | null;
  fin: string | null;
}

interface Perturbation {
  id: string;
  titre: string;
  message: string;
  gravite: Gravity;
  graviteSource: string;
  lignes: ResolvedLine[];
  periodes: NormalizedPeriod[];
  derniereMaj: string | null;
}

const MODE_ORDER: TransportMode[] = ['metro', 'rer', 'tram', 'transilien', 'bus', 'autre'];

export function detectMode(raw: string | null | undefined): TransportMode {
  if (!raw) return 'autre';
  const text = normalizeText(raw);
  if (text.includes('metro')) return 'metro';
  // PRIM renvoie les modes Navitia : "RapidTransit" = RER, "LocalTrain" = Transilien.
  if (text.includes('rer') || text.includes('rapidtransit') || text.includes('rapid transit')) {
    return 'rer';
  }
  if (text.includes('tram')) return 'tram';
  if (text.includes('transilien') || text.includes('train')) return 'transilien';
  if (text.includes('bus')) return 'bus';
  return 'autre';
}

function modeOrNull(raw: string | null | undefined): TransportMode | null {
  return raw ? detectMode(raw) : null;
}

const MODE_PREFIX = /^(?:ligne\s+)?(?:metro|rer|tramway|tram|transilien|train|bus)\s*/;

/**
 * Alias comparables pour une ligne : "M1" ↔ "1" ↔ "Métro 1", "RER A" ↔ "A", "T3a" ↔ "3a".
 * Sert à la résolution heuristique des noms de lignes saisis librement.
 */
export function lineAliases(...parts: Array<string | null | undefined>): Set<string> {
  const aliases = new Set<string>();
  const add = (value: string) => {
    if (!value) return;
    aliases.add(value);
    const stripped = value.replace(MODE_PREFIX, '').trim();
    if (stripped && stripped !== value) aliases.add(stripped);
  };
  for (const part of parts) {
    if (!part) continue;
    add(normalizeText(part).replace(/^ligne\s+/, ''));
  }
  for (const alias of [...aliases]) {
    if (/^m\d+[a-z]?$/.test(alias)) aliases.add(alias.slice(1));
    else if (/^\d+[a-z]?$/.test(alias)) aliases.add(`m${alias}`);
    if (/^t\d+[a-z]?$/.test(alias)) aliases.add(alias.slice(1));
    else if (/^\d+[a-z]?$/.test(alias)) aliases.add(`t${alias}`);
  }
  return aliases;
}

function lineMatches(
  line: ResolvedLine,
  candidate: {
    id?: string | null;
    code?: string | null;
    nom?: string | null;
    mode?: TransportMode | null;
  },
): boolean {
  if (candidate.id && candidate.id === line.id) return true;
  if (
    candidate.mode &&
    line.mode !== 'autre' &&
    candidate.mode !== 'autre' &&
    candidate.mode !== line.mode
  ) {
    return false;
  }
  const right = lineAliases(candidate.code, candidate.nom);
  for (const alias of lineAliases(line.code, line.nom)) {
    if (right.has(alias)) return true;
  }
  return false;
}

function parseLineHint(query: string): { core: string; modeHint?: TransportMode } {
  const nq = normalizeText(query).replace(/^ligne\s+/, '');
  let match: RegExpExecArray | null;
  if ((match = /^m(?:etro)?\s*[-:]?\s*([0-9].*)$/.exec(nq))) {
    return { core: match[1] ?? nq, modeHint: 'metro' };
  }
  if ((match = /^(?:rer|r)\s*([a-e])$/.exec(nq))) {
    return { core: match[1] ?? nq, modeHint: 'rer' };
  }
  if ((match = /^t(?:ram(?:way)?)?\s*[-:]?\s*([0-9].*)$/.exec(nq))) {
    return { core: match[1] ?? nq, modeHint: 'tram' };
  }
  if ((match = /^(?:transilien|train)\s+([a-z])$/.exec(nq))) {
    return { core: match[1] ?? nq, modeHint: 'transilien' };
  }
  return { core: nq };
}

function isObjectId(value: string, prefix: 'stop_area' | 'line'): boolean {
  return new RegExp(`^${prefix}:IDFM:[A-Za-z0-9]+$`).test(value);
}

function upstreamErrorId(error: unknown): string | undefined {
  if (!(error instanceof AppError)) return undefined;
  const id = error.details?.upstreamErrorId;
  return typeof id === 'string' ? id : undefined;
}

function normalizePeriods(
  raw: DisruptionsResponse['disruptions'][number]['applicationPeriods'],
): NormalizedPeriod[] {
  if (!raw) return [];
  const list = Array.isArray(raw) ? raw : [raw];
  return list.map((period) => ({
    debut: period.begin ? fromNavitiaDateTime(period.begin) : null,
    fin: period.end ? fromNavitiaDateTime(period.end) : null,
  }));
}

function normalizeGravity(severity: string): Gravity {
  const text = normalizeText(severity);
  if (text.startsWith('bloqu')) return 'bloquee';
  if (text.startsWith('perturb')) return 'perturbee';
  return 'information';
}

function siriTimeToParisIso(value: string | undefined): string | null {
  if (!value) return null;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? value : toParisIso(date);
}

type VelibRaw = {
  stationcode: string;
  name: string;
  is_installed?: string | boolean | null;
  is_renting?: string | boolean | null;
  is_returning?: string | boolean | null;
  capacity?: number | null;
  numdocksavailable?: number | null;
  numbikesavailable?: number | null;
  mechanical?: number | null;
  ebike?: number | null;
  duedate?: string | null;
  coordonnees_geo: { lon: number; lat: number };
};

interface VelibStation {
  id: string;
  nom: string;
  coordonnees: Coordinates;
  distanceMetres: number;
  velosDisponibles: number;
  velosMecaniques: number;
  velosElectriques: number;
  bornesDisponibles: number;
  capacite: number;
  locationPossible: boolean;
  retourPossible: boolean;
  derniereMaj: string | null;
}

interface VelibStationSummary {
  id: string;
  nom: string;
  coordonnees: Coordinates;
  distanceMetres: number;
  marcheMinutes: number;
}

type VelibOption =
  | {
      disponible: true;
      dureeEstimeeMinutes: number;
      marcheMinutes: number;
      veloMinutes: number;
      distanceVeloMetres: number;
      stationDepart: VelibStationSummary & {
        velosDisponibles: number;
        velosMecaniques: number;
        velosElectriques: number;
      };
      stationArrivee: VelibStationSummary & { bornesDisponibles: number };
      message: string;
    }
  | { disponible: false; message: string };

function isOui(value: string | boolean): boolean {
  return value === true || ['oui', 'true', '1'].includes(String(value).toLowerCase());
}

function truthyFlag(value: boolean | string | undefined): boolean {
  return value === true || value === 'true' || value === '1';
}

function navitiaTimeToMs(value: string): number {
  const iso = fromNavitiaDateTime(value);
  const ms = Date.parse(iso);
  return Number.isNaN(ms) ? 0 : ms;
}

export interface TransportServiceDeps {
  client: PrimClient;
  now?: () => Date;
  logger?: Logger;
  /** Favoris "domicile" / "travail" (HOME_PLACE / WORK_PLACE). */
  favorites?: { home?: string; work?: string };
  /** Remplaçable dans les tests pour le référentiel ouvert des arrêts. */
  fetch?: typeof fetch;
}

/** Logique métier : résolution des noms, appels PRIM et normalisation. */
export class TransportService {
  private readonly now: () => Date;
  private readonly logger?: Logger;
  private readonly fetchImpl: typeof fetch;
  private readonly favorites: { home?: string; work?: string };

  constructor(private readonly deps: TransportServiceDeps) {
    this.now = deps.now ?? (() => new Date());
    this.logger = deps.logger;
    this.fetchImpl = deps.fetch ?? fetch;
    this.favorites = deps.favorites ?? {};
  }

  /** Remplace "domicile"/"travail" (et équivalents) par le favori configuré. */
  private applyFavorite(query: string): string {
    const key = normalizeText(query);
    const isHome = ['domicile', 'maison', 'home'].includes(key);
    const isWork = ['travail', 'bureau', 'boulot', 'work', 'office'].includes(key);
    if (isHome) {
      if (this.favorites.home) return this.favorites.home;
      throw new AppError(
        'VALIDATION_ERROR',
        'Le favori "domicile" n\'est pas configuré. Définissez HOME_PLACE dans l\'environnement.',
      );
    }
    if (isWork) {
      if (this.favorites.work) return this.favorites.work;
      throw new AppError(
        'VALIDATION_ERROR',
        'Le favori "travail" n\'est pas configuré. Définissez WORK_PLACE dans l\'environnement.',
      );
    }
    return query;
  }

  private get client(): PrimClient {
    return this.deps.client;
  }

  // --- Résolution des lieux et des lignes ---

  async rechercherLieu(input: RechercherLieuInput) {
    if (input.type === 'ligne') {
      const data = await this.client.get(
        '/v2/navitia/pt_objects',
        { q: input.q, 'type[]': 'line' },
        ptObjectsResponseSchema,
      );
      const resultats = data.pt_objects
        .filter((item) => item.line)
        .slice(0, input.limite)
        .map((item) => {
          const line = item.line!;
          return {
            id: line.id,
            nom: item.name ?? line.name ?? line.id,
            code: line.code ?? null,
            mode: detectMode(line.physical_modes?.[0]?.name ?? line.commercial_mode?.name),
            type: 'ligne' as const,
          };
        });
      return {
        requete: input.q,
        type: input.type,
        resultats,
        ...(resultats.length === 0 ? { message: `Aucune ligne trouvée pour "${input.q}".` } : {}),
      };
    }

    const typeFilters: Record<
      Exclude<RechercherLieuInput['type'], 'ligne'>,
      string[] | undefined
    > = {
      tous: undefined,
      arret: ['stop_area', 'stop_point'],
      adresse: ['address'],
      lieu: ['poi'],
    };
    const types = typeFilters[input.type];
    const embeddedByType = {
      stop_area: 'arret',
      stop_point: 'arret',
      address: 'adresse',
      poi: 'lieu',
    } as const;

    const data = await this.client.get(
      '/v2/navitia/places',
      { q: input.q, ...(types ? { 'type[]': types } : {}) },
      placesResponseSchema,
    );

    const resultats = data.places
      .flatMap((place) => {
        const embeddedType = place.embedded_type as keyof typeof embeddedByType;
        const kind = embeddedByType[embeddedType];
        if (!kind) return [];
        if (types && !types.includes(place.embedded_type)) return [];
        const embedded = place[embeddedType];
        const coord = coordSchema.safeParse(embedded?.coord ?? undefined);
        return [
          {
            id: place.id,
            nom: place.name ?? embedded?.name ?? embedded?.label ?? place.id,
            type: kind,
            libelle: embedded?.label ?? null,
            coordonnees: coord.success ? { lat: coord.data.lat, lon: coord.data.lon } : null,
          },
        ];
      })
      .slice(0, input.limite);

    return {
      requete: input.q,
      type: input.type,
      resultats,
      ...(resultats.length === 0 ? { message: `Aucun résultat pour "${input.q}".` } : {}),
    };
  }

  private async getStopAreaDetail(id: string): Promise<ResolvedStopArea> {
    const data = await this.client.get(
      `/v2/navitia/stop_areas/${encodeURIComponent(id)}`,
      undefined,
      stopAreaResponseSchema,
    );
    const stopArea = 'stop_areas' in data ? data.stop_areas[0] : data;
    if (!stopArea) throw new AppError('NOT_FOUND', `Arrêt introuvable : "${id}".`);
    return {
      id: stopArea.id,
      nom: stopArea.name ?? id,
      ...(stopArea.coord ? { coord: { lat: stopArea.coord.lat, lon: stopArea.coord.lon } } : {}),
    };
  }

  async resolveStopArea(query: string): Promise<ResolvedStopArea> {
    query = this.applyFavorite(query);
    const trimmed = query.trim();
    if (isObjectId(trimmed, 'stop_area')) return this.getStopAreaDetail(trimmed);
    const stif = /^STIF:StopArea:SP:(\d+):?$/i.exec(trimmed);
    if (stif) return this.getStopAreaDetail(`stop_area:IDFM:${stif[1]}`);

    const data = await this.client.get(
      '/v2/navitia/places',
      { q: trimmed, 'type[]': 'stop_area' },
      placesResponseSchema,
    );
    const place = data.places.find((item) => item.embedded_type === 'stop_area' && item.stop_area);
    const stopArea = place?.stop_area;
    if (!place || !stopArea) {
      throw new AppError(
        'NOT_FOUND',
        `Aucun arrêt trouvé pour "${query}". Essayez un nom de station plus précis ou l'outil rechercher_lieu.`,
      );
    }
    const coord = coordSchema.safeParse(stopArea.coord ?? undefined);
    return {
      id: stopArea.id,
      nom: place.name ?? stopArea.name ?? query,
      ...(coord.success ? { coord: { lat: coord.data.lat, lon: coord.data.lon } } : {}),
    };
  }

  async resolvePlace(query: string): Promise<ResolvedPlace> {
    query = this.applyFavorite(query);
    if (isObjectId(query.trim(), 'stop_area')) {
      const stopArea = await this.getStopAreaDetail(query.trim());
      if (stopArea.coord) return { id: stopArea.id, nom: stopArea.nom, coord: stopArea.coord };
      throw new AppError(
        'NOT_FOUND',
        `Coordonnées introuvables pour l'arrêt "${query}". Utilisez un autre lieu de départ ou d'arrivée.`,
      );
    }
    const data = await this.client.get(
      '/v2/navitia/places',
      { q: query.trim() },
      placesResponseSchema,
    );
    for (const place of data.places) {
      if (
        place.embedded_type === 'administrative_region' ||
        (place.embedded_type !== 'stop_area' &&
          place.embedded_type !== 'stop_point' &&
          place.embedded_type !== 'address' &&
          place.embedded_type !== 'poi')
      ) {
        continue;
      }
      const embedded = place[place.embedded_type];
      if (!embedded) continue;
      const parsedCoord = coordSchema.safeParse(embedded.coord ?? undefined);
      let coord: Coordinates | undefined = parsedCoord.success
        ? { lat: parsedCoord.data.lat, lon: parsedCoord.data.lon }
        : undefined;
      if (!coord && place.embedded_type === 'stop_area') {
        coord = (await this.getStopAreaDetail(place.id)).coord;
      }
      if (!coord) continue;
      return {
        id: place.id,
        nom: place.name ?? embedded.name ?? embedded.label ?? query,
        coord,
      };
    }
    throw new AppError(
      'NOT_FOUND',
      `Lieu introuvable : "${query}". Précisez le nom (station, adresse ou monument).`,
    );
  }

  async resolveLine(query: string): Promise<ResolvedLine> {
    const trimmed = query.trim();
    if (isObjectId(trimmed, 'line')) {
      return { id: trimmed, nom: trimmed, code: null, mode: 'autre' };
    }
    const { core, modeHint } = parseLineHint(trimmed);
    const nq = normalizeText(trimmed).replace(/^ligne\s+/, '');
    const data = await this.client.get(
      '/v2/navitia/pt_objects',
      { q: core, 'type[]': 'line' },
      ptObjectsResponseSchema,
    );
    const candidates = data.pt_objects.flatMap((item) => {
      if (!item.line) return [];
      const line = item.line;
      const mode = detectMode(line.physical_modes?.[0]?.name ?? line.commercial_mode?.name);
      const aliases = lineAliases(line.code, line.name, item.name);
      return [{ line, mode, aliases, nom: item.name ?? line.name ?? line.id }];
    });
    if (candidates.length === 0) {
      throw new AppError(
        'NOT_FOUND',
        `Aucune ligne trouvée pour "${query}". Exemples : "M1", "RER A", "T3a", "Transilien N".`,
      );
    }
    const compatible = modeHint
      ? candidates.filter((c) => c.mode === modeHint || c.mode === 'autre')
      : candidates;
    const pool = compatible.length > 0 ? compatible : candidates;

    const scored = pool
      .map((candidate) => {
        let score = 0;
        if (candidate.aliases.has(nq)) score = 100;
        else if (candidate.aliases.has(core)) score = 90;
        if (modeHint && candidate.mode === modeHint) score += 50;
        return { ...candidate, score };
      })
      .filter((candidate) => candidate.score >= 90);
    scored.sort(
      (a, b) => b.score - a.score || MODE_ORDER.indexOf(a.mode) - MODE_ORDER.indexOf(b.mode),
    );
    // Avec un préfixe de mode explicite ("M99"), on exige une correspondance réelle.
    const chosen = scored[0] ?? (modeHint ? undefined : pool[0]);
    if (!chosen) {
      throw new AppError(
        'NOT_FOUND',
        `Aucune ligne trouvée pour "${query}". Exemples : "M1", "RER A", "T3a", "Transilien N".`,
      );
    }
    return {
      id: chosen.line.id,
      nom: chosen.nom,
      code: chosen.line.code ?? null,
      mode: chosen.mode,
    };
  }

  // --- Info Trafic ---

  private async fetchDisruptions(): Promise<DisruptionsResponse> {
    return this.client.get(
      '/disruptions_bulk/disruptions/v2',
      undefined,
      disruptionsResponseSchema,
    );
  }

  private buildPerturbations(
    data: DisruptionsResponse,
    options: { line?: ResolvedLine; mode?: TransportMode },
  ): { perturbations: Perturbation[]; summary: Record<Gravity, number> } {
    const bulkLines = data.lines;
    const selectedLines = bulkLines.filter((bulkLine) => {
      if (options.line) {
        return (
          bulkLine.id === options.line.id ||
          bulkLine.impactedObjects.some((obj) => obj.id === options.line!.id)
        );
      }
      if (options.mode) return detectMode(bulkLine.mode) === options.mode;
      return true;
    });

    const linesByDisruption = new Map<string, ResolvedLine[]>();
    for (const bulkLine of bulkLines) {
      for (const impacted of bulkLine.impactedObjects) {
        for (const disruptionId of impacted.disruptionIds) {
          const list = linesByDisruption.get(disruptionId) ?? [];
          list.push({
            id: bulkLine.id,
            nom: bulkLine.name ?? bulkLine.shortName ?? bulkLine.id,
            code: bulkLine.shortName ?? null,
            mode: detectMode(bulkLine.mode),
          });
          linesByDisruption.set(disruptionId, list);
        }
      }
    }

    const linkedIds = new Set<string>();
    for (const bulkLine of selectedLines) {
      for (const impacted of bulkLine.impactedObjects) {
        for (const disruptionId of impacted.disruptionIds) linkedIds.add(disruptionId);
      }
    }

    // Filtre "tous" (aucune ligne ni mode) : on inclut aussi les perturbations non rattachées à une ligne.
    const includeOrphans = !options.line && !options.mode;
    const disruptionById = new Map(data.disruptions.map((item) => [item.id, item]));
    const orderedIds = [
      ...new Set([
        ...data.disruptions
          .filter((item) => includeOrphans || linkedIds.has(item.id))
          .map((item) => item.id),
      ]),
    ];

    const perturbations: Perturbation[] = [];
    for (const id of orderedIds) {
      const raw = disruptionById.get(id);
      if (!raw) continue;
      perturbations.push({
        id: raw.id,
        titre: raw.title ?? raw.message?.split('\n')[0] ?? 'Perturbation',
        message: raw.message ?? '',
        gravite: normalizeGravity(raw.severity),
        graviteSource: raw.severity,
        lignes: dedupeLines(linesByDisruption.get(id) ?? []),
        periodes: normalizePeriods(raw.applicationPeriods),
        derniereMaj: raw.lastUpdate ? fromNavitiaDateTime(raw.lastUpdate) : null,
      });
    }

    const summary: Record<Gravity, number> = { bloquee: 0, perturbee: 0, information: 0 };
    for (const perturbation of perturbations) summary[perturbation.gravite] += 1;
    return { perturbations, summary };
  }

  async etatTrafic(input: EtatTraficInput) {
    const data = await this.fetchDisruptions();
    if (input.ligne) {
      const line = await this.resolveLine(input.ligne);
      const { perturbations, summary } = this.buildPerturbations(data, { line });
      return {
        filtres: { ligne: line },
        resume: summary,
        perturbations,
      };
    }
    const mode: TransportMode | 'tous' | undefined =
      input.mode === 'tous' ? undefined : (input.mode ?? undefined);
    if (mode) {
      const { perturbations, summary } = this.buildPerturbations(data, { mode });
      return { filtres: { mode: [mode] }, resume: summary, perturbations };
    }
    if (input.mode === 'tous') {
      const { perturbations, summary } = this.buildPerturbations(data, {});
      return { filtres: { mode: 'tous' }, resume: summary, perturbations };
    }
    // Défaut : trafic métro + RER.
    const metro = this.buildPerturbations(data, { mode: 'metro' });
    const rer = this.buildPerturbations(data, { mode: 'rer' });
    const seen = new Set(metro.perturbations.map((p) => p.id));
    const perturbations = [
      ...metro.perturbations,
      ...rer.perturbations.filter((p) => !seen.has(p.id)),
    ];
    const summary: Record<Gravity, number> = { bloquee: 0, perturbee: 0, information: 0 };
    for (const perturbation of perturbations) summary[perturbation.gravite] += 1;
    return { filtres: { mode: ['metro', 'rer'] }, resume: summary, perturbations };
  }

  async etatLigne(input: EtatLigneInput) {
    const data = await this.fetchDisruptions();
    const ligne = await this.resolveLine(input.ligne);
    const { perturbations, summary } = this.buildPerturbations(data, { line: ligne });
    const etat: 'normale' | Gravity =
      summary.bloquee > 0
        ? 'bloquee'
        : summary.perturbee > 0
          ? 'perturbee'
          : summary.information > 0
            ? 'information'
            : 'normale';
    return { ligne, etat, resume: summary, perturbations };
  }

  // --- Prochains passages (SIRI stop-monitoring) ---

  private lineCodeForSiri(ligne: ResolvedLine): string {
    const lineCode = /^line:IDFM:(.+)$/.exec(ligne.id)?.[1];
    if (!lineCode) {
      throw new AppError(
        'UPSTREAM_BAD_RESPONSE',
        `Identifiant de ligne inattendu pour le temps réel : "${ligne.id}".`,
      );
    }
    return lineCode;
  }

  private async fetchVisits(
    stopAreaId: string,
    lineCode?: string,
  ): Promise<MonitoredVehicleJourney[]> {
    const stopId = /^stop_area:IDFM:(.+)$/.exec(stopAreaId)?.[1];
    if (!stopId) {
      throw new AppError(
        'UPSTREAM_BAD_RESPONSE',
        `Identifiant d'arrêt inattendu pour le temps réel : "${stopAreaId}".`,
      );
    }
    const params: Record<string, QueryValue> = {
      MonitoringRef: `STIF:StopArea:SP:${stopId}:`,
    };
    if (lineCode) params.LineRef = `STIF:Line::${lineCode}:`;
    const data = await this.client.get('/stop-monitoring', params, stopMonitoringResponseSchema);
    return monitoredVisits(data);
  }

  private toPassages(visits: MonitoredVehicleJourney[], nowMs: number): PassageMeta[] {
    return visits.flatMap((journey) => {
      const call = journey.MonitoredCall;
      if (!call) return [];
      const lineCode = extractSiriLineCode(siriText(journey.LineRef));
      const lineName = siriText(journey.PublishedLineName) ?? null;
      const aimed = call.AimedDepartureTime ?? call.AimedArrivalTime;
      const expected = call.ExpectedDepartureTime ?? call.ExpectedArrivalTime;
      const reference = expected ?? aimed;
      const referenceMs = reference ? Date.parse(reference) : Number.NaN;
      // SIRI conserve parfois des passages déjà partis : on ignore tout ce qui est antérieur de plus de 2 min.
      if (Number.isNaN(referenceMs) || referenceMs < nowMs - 120_000) return [];
      const aimedMs = aimed ? Date.parse(aimed) : Number.NaN;
      const expectedMs = expected ? Date.parse(expected) : Number.NaN;
      const delayMinutes =
        Number.isNaN(aimedMs) || Number.isNaN(expectedMs)
          ? null
          : expectedMs >= aimedMs
            ? Math.floor((expectedMs - aimedMs) / 60000)
            : Math.ceil((expectedMs - aimedMs) / 60000);
      const statusSource = siriText(call.DepartureStatus) ?? siriText(call.ArrivalStatus) ?? null;
      const direction =
        siriText(journey.DirectionName) ??
        siriText(call.DestinationDisplay) ??
        siriText(journey.DestinationDisplay) ??
        null;
      const destination =
        siriText(call.DestinationDisplay) ?? siriText(journey.DestinationDisplay) ?? null;
      const platform =
        siriText(call.DeparturePlatformName) ?? siriText(call.ArrivalPlatformName) ?? null;
      return [
        {
          ligne: {
            id: lineCode ? `line:IDFM:${lineCode}` : null,
            code: lineCode,
            nom: lineName,
          },
          direction,
          destination,
          heureTheorique: siriTimeToParisIso(aimed),
          heurePrevue: siriTimeToParisIso(expected ?? aimed),
          retardMinutes: delayMinutes,
          statut: mapRealtimeStatus(statusSource, delayMinutes),
          statutSource: statusSource,
          quai: platform,
          dansMinutes: Math.max(0, Math.round((referenceMs - nowMs) / 60000)),
          _sort: referenceMs,
          _directionText: normalizeText(`${direction ?? ''} ${destination ?? ''}`),
        },
      ];
    });
  }

  private passagesForLine(passages: PassageMeta[], ligne: ResolvedLine): PassageMeta[] {
    return passages.filter((passage) =>
      lineMatches(ligne, {
        id: passage.ligne.id,
        code: passage.ligne.code,
        nom: passage.ligne.nom,
        mode: null,
      }),
    );
  }

  private static withoutMeta({ _sort: _s, _directionText: _d, ...passage }: PassageMeta): Passage {
    return passage;
  }

  async prochainsPassages(input: ProchainsPassagesInput) {
    const arret = await this.resolveStopArea(input.station);
    const ligne = input.ligne ? await this.resolveLine(input.ligne) : undefined;
    const visits = await this.fetchVisits(
      arret.id,
      ligne ? this.lineCodeForSiri(ligne) : undefined,
    );
    const nowMs = this.now().getTime();
    const all = this.toPassages(visits, nowMs);
    const forLine = ligne ? this.passagesForLine(all, ligne) : all;
    const directionFilter = input.direction ? normalizeText(input.direction) : undefined;

    const passages = forLine
      .filter((passage) => !directionFilter || passage._directionText.includes(directionFilter))
      .sort((a, b) => a._sort - b._sort)
      .slice(0, input.limite)
      .map(TransportService.withoutMeta);

    let message: string | undefined;
    if (passages.length === 0) {
      if (visits.length === 0) {
        message =
          "Aucun passage temps réel disponible pour cet arrêt. La couverture temps réel est partielle ; réessayez plus tard ou consultez les horaires théoriques avec l'outil horaires.";
      } else if (ligne && forLine.length === 0) {
        message = `Aucun passage temps réel pour la ligne "${input.ligne}" à cet arrêt (${visits.length} passage(s) concernent d'autres lignes).`;
      } else if (directionFilter) {
        message = `Aucun passage temps réel ne correspond à la direction "${input.direction}".`;
      } else {
        message = 'Aucun passage temps réel disponible pour cet arrêt.';
      }
    }

    return {
      arret: { id: arret.id, nom: arret.nom },
      ...(ligne ? { ligne } : {}),
      ...(input.direction ? { direction: input.direction } : {}),
      passages,
      ...(message ? { message } : {}),
    };
  }

  // --- Horaires théoriques (Navitia stop_schedules) ---

  /** Récupère tous les stop_schedules, en paginant au-delà de 1 000 entrées (rare pour un arrêt). */
  private async fetchStopSchedules(
    stopAreaId: string,
    start: Date,
    durationSeconds: number,
    itemsPerSchedule: number,
  ): Promise<StopSchedule[]> {
    const path = `/v2/navitia/stop_areas/${encodeURIComponent(stopAreaId)}/stop_schedules`;
    const params: Record<string, QueryValue> = {
      from_datetime: toNavitiaDateTime(start),
      data_freshness: 'base_schedule',
      duration: String(durationSeconds),
      items_per_schedule: String(itemsPerSchedule),
      count: '1000',
    };
    const first = await this.client.get(path, params, stopSchedulesResponseSchema);
    const schedules = [...first.stop_schedules];
    const total = first.pagination?.total_result ?? schedules.length;
    let page = first.pagination?.start_page ?? 0;
    while (schedules.length < total && page < 5) {
      page += 1;
      const next = await this.client.get(
        path,
        { ...params, start_page: String(page) },
        stopSchedulesResponseSchema,
      );
      if (next.stop_schedules.length === 0) break;
      schedules.push(...next.stop_schedules);
    }
    return schedules;
  }

  private static scheduleLine(schedule: StopSchedule) {
    const info = schedule.display_informations;
    return {
      id: schedule.route?.line?.id ?? null,
      code: schedule.route?.line?.code ?? info?.code ?? null,
      nom: schedule.route?.line?.name ?? info?.name ?? info?.label ?? null,
      mode: modeOrNull(info?.physical_mode ?? info?.commercial_mode),
    };
  }

  private static scheduleMatchesLine(schedule: StopSchedule, line: ResolvedLine): boolean {
    const info = schedule.display_informations;
    const candidate = TransportService.scheduleLine(schedule);
    return lineMatches(line, { ...candidate, nom: candidate.nom ?? info?.label ?? null });
  }

  async horaires(input: HorairesInput) {
    const arret = await this.resolveStopArea(input.station);
    const ligne = input.ligne ? await this.resolveLine(input.ligne) : undefined;
    const now = this.now();
    let start: Date;
    if (input.date === undefined) {
      start = now;
    } else if (/^\d{4}-\d{2}-\d{2}$/.test(input.date.trim())) {
      const parsed = parseUserDateTime(input.date, now, { rollForward: false });
      const p = parisParts(parsed);
      const n = parisParts(now);
      const sameDay = p.year === n.year && p.month === n.month && p.day === n.day;
      if (sameDay) start = now;
      else if (parsed.getTime() < now.getTime()) {
        throw new AppError(
          'VALIDATION_ERROR',
          `La date "${input.date}" est passée. Utilisez une date future ou HH:mm pour la prochaine occurrence.`,
        );
      } else start = parsed;
    } else {
      start = parseUserDateTime(input.date, now, { rollForward: true });
    }

    const durationSeconds = input.duree * 60;
    let schedules: StopSchedule[];
    let upstreamMessage: string | undefined;
    try {
      schedules = await this.fetchStopSchedules(arret.id, start, durationSeconds, input.limite);
    } catch (error) {
      const fallback = this.scheduleFallback(error, input.station);
      schedules = fallback.schedules;
      upstreamMessage = fallback.message;
    }

    const startMs = start.getTime();
    const chosen = ligne
      ? schedules.filter((schedule) => TransportService.scheduleMatchesLine(schedule, ligne))
      : schedules;
    const departures = chosen
      .flatMap((schedule) => {
        const info = schedule.display_informations;
        const lineInfo = TransportService.scheduleLine(schedule);
        return schedule.date_times.map((dateTime) => {
          return {
            sortMs: navitiaTimeToMs(dateTime.date_time),
            ligne: lineInfo,
            direction: info?.direction ?? info?.headsign ?? info?.label ?? null,
            heure: fromNavitiaDateTime(dateTime.date_time),
            heureTheorique: dateTime.base_date_time
              ? fromNavitiaDateTime(dateTime.base_date_time)
              : null,
            tempsReel: isRealtime(dateTime),
          };
        });
      })
      .filter((departure) => departure.sortMs >= startMs - 60_000)
      .sort((a, b) => a.sortMs - b.sortMs)
      .slice(0, input.limite)
      .map(({ sortMs: _sortMs, ...departure }) => departure);

    const message =
      departures.length === 0
        ? (upstreamMessage ??
          `Aucun départ prévu pour cet arrêt sur la période demandée${ligne ? ` pour la ligne "${ligne.nom}"` : ''}.`)
        : undefined;

    return {
      arret: { id: arret.id, nom: arret.nom },
      ...(ligne ? { ligne } : {}),
      debut: toParisIso(start),
      dureeMinutes: input.duree,
      horaires: departures,
      ...(message ? { message } : {}),
    };
  }

  private scheduleFallback(
    error: unknown,
    station: string,
  ): { schedules: StopSchedule[]; message?: string } {
    const id = upstreamErrorId(error);
    if (
      id === 'no_departure_this_day' ||
      id === 'no_active_circulation_this_day' ||
      id === 'no_solution' ||
      id === 'terminus' ||
      id === 'partial_terminus'
    ) {
      return { schedules: [], message: `Aucun départ prévu (${id}).` };
    }
    if (id === 'date_out_of_bounds') {
      throw new AppError(
        'VALIDATION_ERROR',
        "La date demandée est hors des limites de la base horaire (généralement quelques mois autour d'aujourd'hui).",
      );
    }
    if (id === 'unknown_object') {
      throw new AppError('NOT_FOUND', `Arrêt inconnu du calculateur d'itinéraire : "${station}".`);
    }
    throw error;
  }

  /** Derniers départs de la soirée (ou à partir de la date demandée), un par ligne et direction. */
  async derniersDeparts(input: DerniersDepartsInput) {
    const arret = await this.resolveStopArea(input.station);
    const ligne = input.ligne ? await this.resolveLine(input.ligne) : undefined;
    const now = this.now();
    const hhmmss = (value: number) => String(value).padStart(2, '0');
    let start: Date;
    if (input.date === undefined) {
      const p = parisParts(now);
      const evening = parseUserDateTime(
        `${p.year}-${hhmmss(p.month)}-${hhmmss(p.day)}T20:00`,
        now,
        { rollForward: false },
      );
      start = evening.getTime() > now.getTime() ? evening : now;
    } else if (/^\d{4}-\d{2}-\d{2}$/.test(input.date.trim())) {
      start = parseUserDateTime(`${input.date.trim()}T20:00`, now, { rollForward: false });
      if (start.getTime() < now.getTime() - 60_000) {
        throw new AppError(
          'VALIDATION_ERROR',
          `La date "${input.date}" est passée. Utilisez une date future ou une heure (HH:mm).`,
        );
      }
    } else {
      start = parseUserDateTime(input.date, now, { rollForward: true });
    }

    // Fenêtre : jusqu'à 8 h, plafonnée au prochain 05:00 heure de Paris pour ne pas
    // inclure les premiers trains du lendemain matin.
    const startMs = start.getTime();
    const endMs = Math.min(startMs + 8 * 3600 * 1000, nextParisFiveAm(start).getTime());
    const durationSeconds = Math.max(60, Math.ceil((endMs - startMs) / 1000));
    let schedules: StopSchedule[];
    let upstreamMessage: string | undefined;
    try {
      schedules = await this.fetchStopSchedules(arret.id, start, durationSeconds, 300);
    } catch (error) {
      const fallback = this.scheduleFallback(error, input.station);
      schedules = fallback.schedules;
      upstreamMessage = fallback.message;
    }

    const chosen = ligne
      ? schedules.filter((schedule) => TransportService.scheduleMatchesLine(schedule, ligne))
      : schedules;
    type LastDeparture = {
      sortMs: number;
      ligne: ReturnType<typeof TransportService.scheduleLine>;
      direction: string | null;
      heure: string;
      heureTheorique: string | null;
      tempsReel: boolean;
    };
    const perDirection = new Map<string, LastDeparture>();
    for (const schedule of chosen) {
      const info = schedule.display_informations;
      const lineInfo = TransportService.scheduleLine(schedule);
      const direction = info?.direction ?? info?.headsign ?? info?.label ?? null;
      for (const dateTime of schedule.date_times) {
        const ms = navitiaTimeToMs(dateTime.date_time);
        if (ms < startMs - 60_000 || ms > endMs) continue;
        const key = `${lineInfo.id ?? lineInfo.code ?? ''}|${direction ?? ''}`;
        const existing = perDirection.get(key);
        if (!existing || ms > existing.sortMs) {
          perDirection.set(key, {
            sortMs: ms,
            ligne: lineInfo,
            direction,
            heure: fromNavitiaDateTime(dateTime.date_time),
            heureTheorique: dateTime.base_date_time
              ? fromNavitiaDateTime(dateTime.base_date_time)
              : null,
            tempsReel: isRealtime(dateTime),
          });
        }
      }
    }
    const directionFilter = input.direction ? normalizeText(input.direction) : undefined;
    const derniersDeparts = [...perDirection.values()]
      .filter(
        (item) => !directionFilter || normalizeText(item.direction ?? '').includes(directionFilter),
      )
      .sort((a, b) => b.sortMs - a.sortMs)
      .slice(0, input.limite)
      .map(({ sortMs: _sortMs, ...departure }) => departure);

    const message =
      derniersDeparts.length === 0
        ? (upstreamMessage ??
          `Aucun dernier départ trouvé pour cet arrêt sur la période demandée${ligne ? ` pour la ligne "${ligne.nom}"` : ''}.`)
        : undefined;

    return {
      arret: { id: arret.id, nom: arret.nom },
      ...(ligne ? { ligne } : {}),
      debut: toParisIso(start),
      fin: toParisIso(new Date(endMs)),
      derniersDeparts,
      ...(message ? { message } : {}),
    };
  }

  /** Arrêts desservis par une ligne. */
  async arretsLigne(input: ArretsLigneInput) {
    const ligne = await this.resolveLine(input.ligne);
    let data: {
      stop_areas: Array<{
        id: string;
        name?: string;
        label?: string;
        coord?: { lat: number; lon: number } | null;
      }>;
    };
    try {
      data = await this.client.get(
        `/v2/navitia/lines/${encodeURIComponent(ligne.id)}/stop_areas`,
        { count: '1000' },
        stopAreasResponseSchema,
      );
    } catch (error) {
      if (upstreamErrorId(error) === 'unknown_object') {
        throw new AppError(
          'NOT_FOUND',
          `Ligne inconnue du calculateur d'itinéraire : "${input.ligne}".`,
        );
      }
      throw error;
    }
    const arrets = data.stop_areas
      .map((stop) => ({
        id: stop.id,
        nom: stop.name ?? stop.label ?? stop.id,
        coordonnees: stop.coord ? { lat: stop.coord.lat, lon: stop.coord.lon } : null,
      }))
      .sort((a, b) => a.nom.localeCompare(b.nom, 'fr'));
    return { ligne, arrets };
  }

  /** Requête ODS (référentiels ouverts : arrêts IDFM, stations Vélib'). */
  private async queryOpenData<T>(
    url: string,
    where: string,
    limit: number,
    schema: ZodType<T>,
    sourceLabel: string,
  ): Promise<T> {
    const target = new URL(url);
    target.searchParams.set('limit', String(limit));
    target.searchParams.set('where', where);
    try {
      const response = await this.fetchImpl(target, {
        headers: { Accept: 'application/json' },
        signal: AbortSignal.timeout(8000),
      });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      return schema.parse(await response.json());
    } catch (error) {
      this.logger?.warn(`${sourceLabel} indisponible`, {
        error: error instanceof Error ? error.message : 'unknown',
      });
      throw new AppError(
        'UPSTREAM_UNAVAILABLE',
        `Le référentiel « ${sourceLabel} » est temporairement indisponible.`,
      );
    }
  }

  /** Prochains passages temps réel autour d'un point (arrêts les plus proches, référentiel ouvert IDFM). */
  async departsProches(input: DepartsProchesInput) {
    const ligne = input.ligne ? await this.resolveLine(input.ligne) : undefined;
    const lineCode = ligne ? this.lineCodeForSiri(ligne) : undefined;
    const nowMs = this.now().getTime();

    const nearby = await this.queryOpenData(
      OPEN_DATA_STOPS_URL,
      `within_distance(arrgeopoint,geom'POINT(${input.lon} ${input.lat})',${input.rayon}m)`,
      100,
      nearbyStopsResponseSchema,
      'arrêts Île-de-France Mobilités',
    );

    const byArea = new Map<string, { id: string; nom: string; distanceMetres: number }>();
    for (const stop of nearby.results) {
      const distanceMetres = haversineMetres(
        input.lat,
        input.lon,
        stop.arrgeopoint.lat,
        stop.arrgeopoint.lon,
      );
      const existing = byArea.get(stop.zdaid);
      if (!existing || distanceMetres < existing.distanceMetres) {
        byArea.set(stop.zdaid, {
          id: `stop_area:IDFM:${stop.zdaid}`,
          nom: stop.arrname,
          distanceMetres,
        });
      }
    }
    const areas = [...byArea.values()]
      .sort((a, b) => a.distanceMetres - b.distanceMetres)
      .slice(0, NEARBY_STOP_AREAS)
      .map((area) => ({ ...area, distanceMetres: Math.round(area.distanceMetres) }));

    if (areas.length === 0) {
      return {
        point: { lat: input.lat, lon: input.lon },
        rayonMetres: input.rayon,
        ...(ligne ? { ligne } : {}),
        arrets: [],
        passages: [],
        message: `Aucun arrêt trouvé dans un rayon de ${input.rayon} m.`,
      };
    }

    const visitsByArea = await Promise.allSettled(
      areas.map((area) => this.fetchVisits(area.id, lineCode)),
    );
    type NearbyPassage = Passage & {
      arret: { id: string; nom: string; distanceMetres: number };
      _sort: number;
    };
    const passages = areas
      .flatMap((area, index) => {
        const result = visitsByArea[index];
        if (result?.status !== 'fulfilled') {
          this.logger?.warn('Temps réel indisponible pour un arrêt proche', { arret: area.id });
          return [];
        }
        const all = this.toPassages(result.value, nowMs);
        const filtered = ligne ? this.passagesForLine(all, ligne) : all;
        return filtered.map((passage) => ({
          ...TransportService.withoutMeta(passage),
          arret: { id: area.id, nom: area.nom, distanceMetres: area.distanceMetres },
          _sort: passage._sort,
        }));
      })
      .sort((a, b) => a._sort - b._sort)
      .slice(0, input.limite)
      .map(({ _sort: _sortMs, ...passage }) => passage as NearbyPassage);

    return {
      point: { lat: input.lat, lon: input.lon },
      rayonMetres: input.rayon,
      ...(ligne ? { ligne } : {}),
      arrets: areas.map((area) => ({
        id: area.id,
        nom: area.nom,
        distanceMetres: area.distanceMetres,
      })),
      passages,
      ...(passages.length === 0
        ? {
            message:
              "Aucun passage temps réel disponible autour de ce point. La couverture temps réel est partielle ; réessayez plus tard ou utilisez l'outil horaires.",
          }
        : {}),
    };
  }

  // --- Vélib' (référentiel ouvert opendata.paris.fr) ---

  private toVelibStation(raw: VelibRaw, lat: number, lon: number): VelibStation | null {
    const installed =
      raw.is_installed === undefined || raw.is_installed === null ? true : isOui(raw.is_installed);
    if (!installed) return null;
    const renting =
      raw.is_renting === undefined || raw.is_renting === null ? true : isOui(raw.is_renting);
    const returning =
      raw.is_returning === undefined || raw.is_returning === null ? true : isOui(raw.is_returning);
    const bikes = renting ? (raw.numbikesavailable ?? 0) : 0;
    const docks = returning ? (raw.numdocksavailable ?? 0) : 0;
    const updatedMs = raw.duedate ? Date.parse(raw.duedate) : Number.NaN;
    return {
      id: raw.stationcode,
      nom: raw.name,
      coordonnees: { lat: raw.coordonnees_geo.lat, lon: raw.coordonnees_geo.lon },
      distanceMetres: Math.round(
        haversineMetres(lat, lon, raw.coordonnees_geo.lat, raw.coordonnees_geo.lon),
      ),
      velosDisponibles: bikes,
      velosMecaniques: Math.min(raw.mechanical ?? 0, bikes),
      velosElectriques: Math.min(raw.ebike ?? 0, bikes),
      bornesDisponibles: docks,
      capacite: raw.capacity ?? 0,
      locationPossible: renting && bikes > 0,
      retourPossible: returning && docks > 0,
      derniereMaj: Number.isNaN(updatedMs)
        ? (raw.duedate ?? null)
        : toParisIso(new Date(updatedMs)),
    };
  }

  private async fetchVelibNearby(lat: number, lon: number): Promise<VelibStation[]> {
    const data = await this.queryOpenData(
      VELIB_STATIONS_URL,
      `within_distance(coordonnees_geo,geom'POINT(${lon} ${lat})',${VELIB_SEARCH_RADIUS_M}m)`,
      100,
      velibStationsResponseSchema,
      'stations Vélib’ Métropole',
    );
    return data.results.flatMap((raw) => {
      const station = this.toVelibStation(raw, lat, lon);
      return station && station.distanceMetres <= VELIB_SEARCH_RADIUS_M ? [station] : [];
    });
  }

  /** Stations Vélib' autour d'un point, avec vélos et bornes disponibles en temps réel. */
  async velibProches(input: VelibProchesInput) {
    const data = await this.queryOpenData(
      VELIB_STATIONS_URL,
      `within_distance(coordonnees_geo,geom'POINT(${input.lon} ${input.lat})',${input.rayon}m)`,
      100,
      velibStationsResponseSchema,
      'stations Vélib’ Métropole',
    );
    const stations = data.results
      .flatMap((raw) => {
        const station = this.toVelibStation(raw, input.lat, input.lon);
        return station && station.distanceMetres <= input.rayon ? [station] : [];
      })
      .filter((station) =>
        input.besoin === 'tous'
          ? true
          : input.besoin === 'velos'
            ? station.locationPossible
            : station.retourPossible,
      )
      .sort((a, b) => a.distanceMetres - b.distanceMetres)
      .slice(0, input.limite);
    return {
      point: { lat: input.lat, lon: input.lon },
      rayonMetres: input.rayon,
      besoin: input.besoin,
      stations,
      ...(stations.length === 0
        ? {
            message: `Aucune station Vélib' correspondante dans un rayon de ${input.rayon} m.`,
          }
        : {}),
    };
  }

  /** Meilleure option Vélib' (marche + vélo + marche) entre deux coordonnées ; ne fait jamais échouer l'itinéraire. */
  private async computeVelibOption(
    origin: Coordinates,
    destination: Coordinates,
  ): Promise<VelibOption> {
    try {
      const [departStations, arriveeStations] = await Promise.all([
        this.fetchVelibNearby(origin.lat, origin.lon),
        this.fetchVelibNearby(destination.lat, destination.lon),
      ]);
      const starts = departStations.filter((station) => station.locationPossible);
      const ends = arriveeStations.filter((station) => station.retourPossible);
      if (starts.length === 0 || ends.length === 0) {
        return {
          disponible: false,
          message:
            starts.length === 0
              ? "Aucune station Vélib' avec des vélos disponibles à moins de 800 m du départ."
              : "Aucune station Vélib' avec des bornes libres à moins de 800 m de l'arrivée.",
        };
      }
      let best:
        | {
            start: VelibStation;
            end: VelibStation;
            walkStartMin: number;
            bikeMin: number;
            walkEndMin: number;
            totalMin: number;
            bikeM: number;
          }
        | undefined;
      for (const start of starts) {
        for (const end of ends) {
          const walkStartM =
            haversineMetres(origin.lat, origin.lon, start.coordonnees.lat, start.coordonnees.lon) *
            WALK_FACTOR;
          const bikeM =
            haversineMetres(
              start.coordonnees.lat,
              start.coordonnees.lon,
              end.coordonnees.lat,
              end.coordonnees.lon,
            ) * BIKE_FACTOR;
          const walkEndM =
            haversineMetres(
              end.coordonnees.lat,
              end.coordonnees.lon,
              destination.lat,
              destination.lon,
            ) * WALK_FACTOR;
          const walkStartMin = Math.max(1, Math.round(walkStartM / WALK_METRES_PER_MINUTE));
          const bikeMin = Math.max(1, Math.round(bikeM / BIKE_METRES_PER_MINUTE));
          const walkEndMin = Math.max(1, Math.round(walkEndM / WALK_METRES_PER_MINUTE));
          const totalMin = walkStartMin + bikeMin + walkEndMin;
          if (!best || totalMin < best.totalMin) {
            best = { start, end, walkStartMin, bikeMin, walkEndMin, totalMin, bikeM };
          }
        }
      }
      if (!best)
        return { disponible: false, message: "Aucune combinaison de stations Vélib' trouvée." };
      return {
        disponible: true,
        dureeEstimeeMinutes: best.totalMin,
        marcheMinutes: best.walkStartMin + best.walkEndMin,
        veloMinutes: best.bikeMin,
        distanceVeloMetres: Math.round(best.bikeM),
        stationDepart: {
          id: best.start.id,
          nom: best.start.nom,
          coordonnees: best.start.coordonnees,
          distanceMetres: best.start.distanceMetres,
          marcheMinutes: best.walkStartMin,
          velosDisponibles: best.start.velosDisponibles,
          velosMecaniques: best.start.velosMecaniques,
          velosElectriques: best.start.velosElectriques,
        },
        stationArrivee: {
          id: best.end.id,
          nom: best.end.nom,
          coordonnees: best.end.coordonnees,
          distanceMetres: best.end.distanceMetres,
          marcheMinutes: best.walkEndMin,
          bornesDisponibles: best.end.bornesDisponibles,
        },
        message:
          'Estimation indicative (distance à vol d’oiseau majorée de 25 %, marche 4,8 km/h, vélo 15 km/h) ; vérifiez les stations sur place.',
      };
    } catch (error) {
      this.logger?.warn('Option Vélib’ indisponible', {
        code: error instanceof AppError ? error.code : 'unknown',
      });
      return { disponible: false, message: "Stations Vélib' momentanément indisponibles." };
    }
  }

  // --- Itinéraire (Navitia journeys) ---

  async itineraire(input: ItineraireInput) {
    const [depart, arrivee] = await Promise.all([
      this.resolvePlace(input.depart),
      this.resolvePlace(input.arrivee),
    ]);
    const now = this.now();
    const heure = parseUserDateTime(input.heure, now, { rollForward: true });
    const from = `${depart.coord.lon};${depart.coord.lat}`;
    const to = `${arrivee.coord.lon};${arrivee.coord.lat}`;
    const arriveBy = truthyFlag(input.arriverPar);
    const accessible = truthyFlag(input.accessible);
    const avoidBus = truthyFlag(input.eviterBus);
    const params: Record<string, QueryValue> = {
      from,
      to,
      datetime: toNavitiaDateTime(heure),
      datetime_represents: arriveBy ? 'arrival' : 'departure',
    };
    if (accessible) params.wheelchair = 'true';
    if (input.correspondancesMax !== undefined) {
      params.max_nb_transfers = String(input.correspondancesMax);
    }
    // Assez de candidats pour pouvoir retirer les trajets en bus sans perdre le quota demandé.
    if (avoidBus) params.count = String(Math.max(input.limite * 4, 10));

    let journeys: Journey[];
    try {
      const data = await this.client.get('/v2/navitia/journeys', params, journeysResponseSchema);
      journeys = data.journeys;
    } catch (error) {
      const id = upstreamErrorId(error);
      if (
        id === 'no_solution' ||
        id === 'no_departure_this_day' ||
        id === 'no_active_circulation_this_day'
      ) {
        throw new AppError(
          'NO_JOURNEY',
          "Aucun itinéraire trouvé entre ces deux lieux à l'heure demandée. Essayez une autre heure ou vérifiez les lieux.",
          { upstreamErrorId: id },
        );
      }
      if (id === 'date_out_of_bounds') {
        throw new AppError(
          'VALIDATION_ERROR',
          "L'heure demandée est hors des limites du calculateur d'itinéraires (généralement quelques mois autour d'aujourd'hui).",
        );
      }
      if (id === 'no_origin' || id === 'no_destination' || id === 'unknown_object') {
        throw new AppError(
          'NOT_FOUND',
          "Un des lieux demandés n'est pas reconnu par le calculateur d'itinéraires.",
          {
            upstreamErrorId: id,
          },
        );
      }
      throw error;
    }

    if (avoidBus) {
      journeys = journeys.filter(
        (journey) =>
          !journey.sections.some(
            (section) =>
              section.type === 'public_transport' &&
              modeOrNull(
                section.display_informations?.physical_mode ??
                  section.display_informations?.commercial_mode,
              ) === 'bus',
          ),
      );
    }

    if (journeys.length === 0) {
      throw new AppError(
        'NO_JOURNEY',
        avoidBus
          ? "Aucun itinéraire sans bus trouvé entre ces deux lieux à l'heure demandée. Réessayez sans eviterBus."
          : "Aucun itinéraire trouvé entre ces deux lieux à l'heure demandée. Essayez une autre heure ou vérifiez les lieux.",
      );
    }

    const selected = journeys.slice(0, input.limite);

    // Perturbations sur les lignes empruntées : information auxiliaire, ne fait jamais échouer l'itinéraire.
    type Alert = { id: string; titre: string; gravite: Gravity };
    let alertsByLine: Map<string, Alert[]> | undefined;
    try {
      const lineIds = new Set<string>();
      for (const journey of selected) {
        for (const section of journey.sections) {
          const lineId = journeyLineId(section);
          if (lineId) lineIds.add(lineId);
        }
      }
      const data = await this.fetchDisruptions();
      alertsByLine = new Map();
      for (const lineId of lineIds) {
        const { perturbations } = this.buildPerturbations(data, {
          line: { id: lineId, nom: lineId, code: null, mode: 'autre' },
        });
        if (perturbations.length > 0) {
          alertsByLine.set(
            lineId,
            perturbations.map((p) => ({ id: p.id, titre: p.titre, gravite: p.gravite })),
          );
        }
      }
    } catch (error) {
      this.logger?.warn('Perturbations indisponibles pour les itinéraires', {
        code: error instanceof AppError ? error.code : 'unknown',
      });
      alertsByLine = undefined;
    }

    const itineraires = selected.map((journey) => {
      const sections = journey.sections.map(normalizeSection);
      const alertes: Array<{
        ligne: { id: string; nom: string | null; code: string | null };
        perturbations: Alert[];
      }> = [];
      if (alertsByLine) {
        const seen = new Set<string>();
        for (const section of sections) {
          if (section.type !== 'transport_public' || !('ligne' in section)) continue;
          const lineId = section.ligne.id;
          if (!lineId || seen.has(lineId)) continue;
          seen.add(lineId);
          const perturbations = alertsByLine.get(lineId);
          if (perturbations && perturbations.length > 0) {
            alertes.push({
              ligne: { id: lineId, nom: section.ligne.nom, code: section.ligne.code },
              perturbations,
            });
          }
        }
      }
      return {
        dureeMinutes: Math.round(journey.duration / 60),
        depart: journey.departure_date_time
          ? fromNavitiaDateTime(journey.departure_date_time)
          : null,
        arrivee: journey.arrival_date_time ? fromNavitiaDateTime(journey.arrival_date_time) : null,
        correspondances: journey.nb_transfers ?? 0,
        statut: journey.status ?? null,
        alertes,
        sections,
      };
    });

    this.logger?.debug('Itinéraires calculés', { count: itineraires.length });

    const velib = truthyFlag(input.velib)
      ? await this.computeVelibOption(depart.coord, arrivee.coord)
      : undefined;

    return {
      depart: { requete: input.depart, nom: depart.nom, coordonnees: depart.coord },
      arrivee: { requete: input.arrivee, nom: arrivee.nom, coordonnees: arrivee.coord },
      heure: toParisIso(heure),
      typeHeure: arriveBy ? 'arrivee' : 'depart',
      itineraires,
      ...(alertsByLine ? {} : { alertesIndisponibles: true }),
      ...(velib ? { velib } : {}),
    };
  }

  /** Version condensée : le meilleur itinéraire et ses alertes en un seul appel. */
  async briefTrajet(input: BriefTrajetInput) {
    const result = await this.itineraire({ ...input, limite: 1 });
    const itineraire = result.itineraires[0]!;
    return {
      depart: result.depart,
      arrivee: result.arrivee,
      heure: result.heure,
      typeHeure: result.typeHeure,
      itineraire,
      alertes: itineraire.alertes,
      ...(result.alertesIndisponibles ? { alertesIndisponibles: true } : {}),
      ...(result.velib ? { velib: result.velib } : {}),
    };
  }
}

function dedupeLines(lines: ResolvedLine[]): ResolvedLine[] {
  const seen = new Set<string>();
  return lines.filter((line) => {
    if (seen.has(line.id)) return false;
    seen.add(line.id);
    return true;
  });
}

function isRealtime(dateTime: {
  date_time: string;
  base_date_time?: string | null;
  data_freshness?: string | null;
}): boolean {
  return (
    (dateTime.data_freshness !== null &&
      dateTime.data_freshness !== undefined &&
      dateTime.data_freshness !== 'base_schedule') ||
    (dateTime.base_date_time !== null &&
      dateTime.base_date_time !== undefined &&
      dateTime.base_date_time !== dateTime.date_time)
  );
}

function journeyLineId(section: JourneySection): string | null {
  return section.links?.find((link) => link.type === 'line')?.id ?? null;
}

/** Prochain 05:00 heure de Paris strictement après l'instant donné. */
function nextParisFiveAm(start: Date): Date {
  const p = parisParts(start);
  const dateAt = (dayOffset: number) => {
    const date = new Date(Date.UTC(p.year, p.month - 1, p.day + dayOffset));
    const pad = (value: number) => String(value).padStart(2, '0');
    return `${date.getUTCFullYear()}-${pad(date.getUTCMonth() + 1)}-${pad(date.getUTCDate())}`;
  };
  const sameDay = parseUserDateTime(`${dateAt(0)}T05:00`, start, { rollForward: false });
  return sameDay.getTime() > start.getTime()
    ? sameDay
    : parseUserDateTime(`${dateAt(1)}T05:00`, start, { rollForward: false });
}

/** Distance à vol d'oiseau (formule de haversine), en mètres. */
function haversineMetres(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const rad = (deg: number) => (deg * Math.PI) / 180;
  const dLat = rad(lat2 - lat1);
  const dLon = rad(lon2 - lon1);
  const a =
    Math.sin(dLat / 2) ** 2 + Math.cos(rad(lat1)) * Math.cos(rad(lat2)) * Math.sin(dLon / 2) ** 2;
  return 2 * 6_371_000 * Math.asin(Math.sqrt(a));
}

function extractSiriLineCode(lineRef: string | undefined): string | null {
  if (!lineRef) return null;
  const match = /^STIF:Line::([^:]+):?$/.exec(lineRef);
  return match?.[1] ?? lineRef;
}

function mapRealtimeStatus(
  status: string | null,
  delayMinutes: number | null,
): 'a_l_heure' | 'retarde' | 'en_avance' | 'supprime' | 'inconnu' {
  const normalized = status ? normalizeText(status) : '';
  if (normalized === 'cancelled' || normalized === 'canceled') return 'supprime';
  if (normalized === 'delayed') return 'retarde';
  if (normalized === 'early') return 'en_avance';
  if (normalized === 'ontime') return 'a_l_heure';
  if (!status && delayMinutes !== null) {
    if (delayMinutes >= 1) return 'retarde';
    if (delayMinutes <= -1) return 'en_avance';
  }
  return 'inconnu';
}

function normalizeSection(section: JourneySection) {
  const info = section.display_informations ?? undefined;
  const base = {
    dureeMinutes: section.duration != null ? Math.round(section.duration / 60) : null,
    depart: section.departure_date_time ? fromNavitiaDateTime(section.departure_date_time) : null,
    arrivee: section.arrival_date_time ? fromNavitiaDateTime(section.arrival_date_time) : null,
    de: section.from?.name ?? null,
    vers: section.to?.name ?? null,
  };
  if (section.type === 'public_transport') {
    return {
      ...base,
      type: 'transport_public' as const,
      mode: modeOrNull(info?.physical_mode ?? info?.commercial_mode),
      ligne: {
        id: journeyLineId(section),
        code: info?.code ?? null,
        nom: info?.name ?? info?.label ?? null,
        direction: info?.direction ?? info?.headsign ?? null,
        reseau: info?.network ?? null,
      },
    };
  }
  if (section.type === 'street_network') {
    return { ...base, type: 'rue' as const, mode: section.mode ?? null };
  }
  if (section.type === 'waiting') return { ...base, type: 'attente' as const };
  if (section.type === 'transfer') return { ...base, type: 'correspondance' as const };
  return { ...base, type: section.type };
}
