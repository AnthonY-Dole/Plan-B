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
  placesResponseSchema,
  ptObjectsResponseSchema,
  siriText,
  stopAreaResponseSchema,
  stopMonitoringResponseSchema,
  stopSchedulesResponseSchema,
  type DisruptionsResponse,
  type Journey,
  type JourneySection,
  type StopSchedule,
} from '../prim/schemas.js';
import type {
  EtatLigneInput,
  EtatTraficInput,
  HorairesInput,
  ItineraireInput,
  ProchainsPassagesInput,
  RechercherLieuInput,
} from '../schemas/transport.js';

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

function navitiaTimeToMs(value: string): number {
  const iso = fromNavitiaDateTime(value);
  const ms = Date.parse(iso);
  return Number.isNaN(ms) ? 0 : ms;
}

export interface TransportServiceDeps {
  client: PrimClient;
  now?: () => Date;
  logger?: Logger;
}

/** Logique métier des 6 outils : résolution des noms, appels PRIM et normalisation en français. */
export class TransportService {
  private readonly now: () => Date;
  private readonly logger?: Logger;

  constructor(private readonly deps: TransportServiceDeps) {
    this.now = deps.now ?? (() => new Date());
    this.logger = deps.logger;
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

  async prochainsPassages(input: ProchainsPassagesInput) {
    const arret = await this.resolveStopArea(input.station);
    const ligne = input.ligne ? await this.resolveLine(input.ligne) : undefined;
    const stopId = /^stop_area:IDFM:(.+)$/.exec(arret.id)?.[1];
    if (!stopId) {
      throw new AppError(
        'UPSTREAM_BAD_RESPONSE',
        `Identifiant d'arrêt inattendu pour le temps réel : "${arret.id}".`,
      );
    }
    const params: Record<string, QueryValue> = {
      MonitoringRef: `STIF:StopArea:SP:${stopId}:`,
    };
    if (ligne) {
      const lineCode = /^line:IDFM:(.+)$/.exec(ligne.id)?.[1];
      if (!lineCode) {
        throw new AppError(
          'UPSTREAM_BAD_RESPONSE',
          `Identifiant de ligne inattendu pour le temps réel : "${ligne.id}".`,
        );
      }
      params.LineRef = `STIF:Line::${lineCode}:`;
    }
    const data = await this.client.get('/stop-monitoring', params, stopMonitoringResponseSchema);
    const visits = monitoredVisits(data);
    const nowMs = this.now().getTime();
    const directionFilter = input.direction ? normalizeText(input.direction) : undefined;

    let forLine = 0;
    const passages = visits
      .flatMap((journey) => {
        const call = journey.MonitoredCall;
        if (!call) return [];
        const lineCode = extractSiriLineCode(siriText(journey.LineRef));
        const lineName = siriText(journey.PublishedLineName) ?? null;
        if (ligne) {
          const matches = lineMatches(ligne, {
            id: lineCode ? `line:IDFM:${lineCode}` : null,
            code: lineCode,
            nom: lineName,
            mode: null,
          });
          if (!matches) return [];
          forLine += 1;
        }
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
        const statut = mapRealtimeStatus(statusSource, delayMinutes);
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
            statut,
            statutSource: statusSource,
            quai: platform,
            dansMinutes: Math.max(0, Math.round((referenceMs - nowMs) / 60000)),
            _sort: referenceMs,
            _directionText: normalizeText(`${direction ?? ''} ${destination ?? ''}`),
          },
        ];
      })
      .filter((passage) => {
        if (!directionFilter) return true;
        return passage._directionText.includes(directionFilter);
      })
      .sort((a, b) => a._sort - b._sort)
      .slice(0, input.limite)
      .map(({ _sort, _directionText, ...passage }) => passage);

    let message: string | undefined;
    if (passages.length === 0) {
      if (visits.length === 0) {
        message =
          "Aucun passage temps réel disponible pour cet arrêt. La couverture temps réel est partielle ; réessayez plus tard ou consultez les horaires théoriques avec l'outil horaires.";
      } else if (ligne && forLine === 0) {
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
      // Navitia pagine les stop_schedules (10 par défaut) : on demande tout en un appel,
      // puis on enchaîne les pages s'il y a plus de 1 000 horaires (rare pour un arrêt).
      const path = `/v2/navitia/stop_areas/${encodeURIComponent(arret.id)}/stop_schedules`;
      const params: Record<string, QueryValue> = {
        from_datetime: toNavitiaDateTime(start),
        data_freshness: 'base_schedule',
        duration: String(durationSeconds),
        items_per_schedule: String(input.limite),
        count: '1000',
      };
      const first = await this.client.get(path, params, stopSchedulesResponseSchema);
      schedules = [...first.stop_schedules];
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
    } catch (error) {
      const id = upstreamErrorId(error);
      if (
        id === 'no_departure_this_day' ||
        id === 'no_active_circulation_this_day' ||
        id === 'no_solution' ||
        id === 'terminus' ||
        id === 'partial_terminus'
      ) {
        schedules = [];
        upstreamMessage = `Aucun départ prévu (${id}).`;
      } else if (id === 'date_out_of_bounds') {
        throw new AppError(
          'VALIDATION_ERROR',
          "La date demandée est hors des limites de la base horaire (généralement quelques mois autour d'aujourd'hui).",
        );
      } else if (id === 'unknown_object') {
        throw new AppError(
          'NOT_FOUND',
          `Arrêt inconnu du calculateur d'itinéraire : "${input.station}".`,
        );
      } else {
        throw error;
      }
    }

    const startMs = start.getTime();
    const matchesLine = (schedule: StopSchedule, line: ResolvedLine): boolean => {
      const info = schedule.display_informations;
      const candidate = {
        id: schedule.route?.line?.id ?? null,
        code: schedule.route?.line?.code ?? info?.code ?? null,
        nom: schedule.route?.line?.name ?? info?.name ?? info?.label ?? null,
        mode: modeOrNull(info?.physical_mode ?? info?.commercial_mode),
      };
      return lineMatches(line, candidate);
    };

    const chosen = ligne ? schedules.filter((schedule) => matchesLine(schedule, ligne)) : schedules;
    const departures = chosen
      .flatMap((schedule) => {
        const info = schedule.display_informations;
        const lineInfo = {
          id: schedule.route?.line?.id ?? null,
          code: schedule.route?.line?.code ?? info?.code ?? null,
          nom: schedule.route?.line?.name ?? info?.name ?? info?.label ?? null,
          mode: modeOrNull(info?.physical_mode ?? info?.commercial_mode),
        };
        return schedule.date_times.map((dateTime) => {
          const realtime =
            (dateTime.data_freshness !== null &&
              dateTime.data_freshness !== undefined &&
              dateTime.data_freshness !== 'base_schedule') ||
            (dateTime.base_date_time !== null &&
              dateTime.base_date_time !== undefined &&
              dateTime.base_date_time !== dateTime.date_time);
          return {
            sortMs: navitiaTimeToMs(dateTime.date_time),
            ligne: lineInfo,
            direction: info?.direction ?? info?.headsign ?? info?.label ?? null,
            heure: fromNavitiaDateTime(dateTime.date_time),
            heureTheorique: dateTime.base_date_time
              ? fromNavitiaDateTime(dateTime.base_date_time)
              : null,
            tempsReel: realtime,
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

    let journeys: Journey[];
    try {
      const data = await this.client.get(
        '/v2/navitia/journeys',
        {
          from,
          to,
          datetime: toNavitiaDateTime(heure),
          datetime_represents: input.arriverPar ? 'arrival' : 'departure',
        },
        journeysResponseSchema,
      );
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

    if (journeys.length === 0) {
      throw new AppError(
        'NO_JOURNEY',
        "Aucun itinéraire trouvé entre ces deux lieux à l'heure demandée. Essayez une autre heure ou vérifiez les lieux.",
      );
    }

    const itineraires = journeys.slice(0, input.limite).map((journey) => ({
      dureeMinutes: Math.round(journey.duration / 60),
      depart: journey.departure_date_time ? fromNavitiaDateTime(journey.departure_date_time) : null,
      arrivee: journey.arrival_date_time ? fromNavitiaDateTime(journey.arrival_date_time) : null,
      correspondances: journey.nb_transfers ?? 0,
      statut: journey.status ?? null,
      sections: journey.sections.map(normalizeSection),
    }));

    this.logger?.debug('Itinéraires calculés', { count: itineraires.length });

    return {
      depart: { requete: input.depart, nom: depart.nom, coordonnees: depart.coord },
      arrivee: { requete: input.arrivee, nom: arrivee.nom, coordonnees: arrivee.coord },
      heure: toParisIso(heure),
      typeHeure: input.arriverPar ? 'arrivee' : 'depart',
      itineraires,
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
