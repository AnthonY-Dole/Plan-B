import { z } from 'zod';
import { parseUserDateTime } from '../lib/time.js';

const optionalText = (max: number) => z.string().trim().min(1).max(max);

function isValidDateTime(value: string): boolean {
  try {
    parseUserDateTime(value, new Date(), { rollForward: false });
    return true;
  } catch {
    return false;
  }
}

const dateTimeText = optionalText(40).refine(isValidDateTime, {
  message:
    'Date ou heure invalide. Formats acceptés : HH:mm, YYYY-MM-DD, YYYY-MM-DDTHH:mm, ISO 8601 avec fuseau ou YYYYMMDDTHHMMSS.',
});
const limit = (max: number, fallback: number) =>
  z.coerce.number().int().min(1).max(max).default(fallback);

export const lieuTypes = ['tous', 'arret', 'ligne', 'adresse', 'lieu'] as const;
export const modes = ['metro', 'rer', 'transilien', 'tram', 'bus', 'tous'] as const;

export const rechercherLieuInput = z.object({
  q: optionalText(100).describe(
    'Texte recherché : nom d’arrêt, de station, de ligne, adresse ou lieu.',
  ),
  type: z
    .enum(lieuTypes)
    .default('tous')
    .describe('Type de résultat : tous (arrêts, adresses, lieux), arret, ligne, adresse ou lieu.'),
  limite: limit(20, 5).describe('Nombre maximum de résultats (1 à 20, défaut 5).'),
});

export const etatTraficInput = z.object({
  ligne: optionalText(50)
    .optional()
    .describe('Ligne à cibler, ex. "M1", "RER A", "T3a", "Transilien N" ou "line:IDFM:C01743".'),
  mode: z
    .enum(modes)
    .optional()
    .describe(
      'Mode à cibler : metro, rer, transilien, tram, bus ou tous. Sans ligne ni mode : métro + RER.',
    ),
});

export const etatLigneInput = z.object({
  ligne: optionalText(50).describe(
    'Ligne à inspecter, ex. "M1", "RER A", "T3a", "Transilien N" ou "line:IDFM:C01743".',
  ),
});

export const prochainsPassagesInput = z.object({
  station: optionalText(100).describe(
    'Nom de la station ou de l’arrêt, ex. "Châtelet", "Gare du Nord", "La Défense".',
  ),
  ligne: optionalText(50)
    .optional()
    .describe('Filtre optionnel sur une ligne, ex. "M1", "RER A", "T3a".'),
  direction: optionalText(100)
    .optional()
    .describe(
      'Filtre optionnel sur la direction ou la destination (recherche partielle, ex. "Nation", "Saint-Germain").',
    ),
  limite: limit(30, 6).describe('Nombre maximum de passages (1 à 30, défaut 6).'),
});

export const horairesInput = z.object({
  station: optionalText(100).describe(
    'Nom de la station ou de l’arrêt, ex. "Châtelet", "Gare du Nord".',
  ),
  ligne: optionalText(50)
    .optional()
    .describe('Filtre optionnel sur une ligne, ex. "M1", "RER A", "T3a".'),
  date: dateTimeText
    .optional()
    .describe(
      'Début de la plage : HH:mm (prochaine occurrence), YYYY-MM-DD, YYYY-MM-DDTHH:mm, ISO 8601 avec fuseau ou YYYYMMDDTHHMMSS. Défaut : maintenant.',
    ),
  duree: z.coerce
    .number()
    .int()
    .min(15)
    .max(360)
    .default(120)
    .describe('Durée de la plage en minutes (15 à 360, défaut 120).'),
  limite: limit(50, 10).describe('Nombre maximum de départs retournés (1 à 50, défaut 10).'),
});

// Les booléens arrivent en vrai booléen (MCP) ou en texte (query REST) : normalisés par truthyFlag côté service.
const flag = z.union([z.boolean(), z.enum(['true', 'false', '1', '0'])]).optional();

const arrivalFlag = flag;

const itineraireFields = {
  depart: optionalText(150).describe(
    'Point de départ : nom d’arrêt, adresse, lieu ou favori ("domicile", "travail").',
  ),
  arrivee: optionalText(150).describe(
    'Point d’arrivée : nom d’arrêt, adresse, lieu ou favori ("domicile", "travail").',
  ),
  heure: dateTimeText
    .optional()
    .describe(
      'Heure de départ (ou d’arrivée si arriverPar=true) : HH:mm, YYYY-MM-DDTHH:mm, ISO 8601 avec fuseau ou YYYYMMDDTHHMMSS. Défaut : maintenant.',
    ),
  arriverPar: arrivalFlag.describe(
    'Si true, heure est l’heure d’arrivée souhaitée (nécessite heure). Défaut : false (départ à heure).',
  ),
  limite: limit(10, 3).describe('Nombre maximum d’itinéraires (1 à 10, défaut 3).'),
  accessible: flag.describe(
    'Si true, privilégie les trajets accessibles (PMR, paramètre wheelchair de Navitia). Défaut : false.',
  ),
  correspondancesMax: z.coerce
    .number()
    .int()
    .min(0)
    .max(4)
    .optional()
    .describe('Nombre maximum de correspondances (0 à 4).'),
  eviterBus: flag.describe(
    'Si true, retire les itinéraires contenant un trajet en bus. Défaut : false.',
  ),
  velib: flag.describe(
    "Si true, ajoute une option Vélib' (marche + vélo + marche, stations avec vélos/bornes disponibles) au résultat. Défaut : false.",
  ),
};

const requireHeureForArrival = (value: {
  arriverPar?: boolean | 'true' | 'false' | '1' | '0';
  heure?: string;
}) => {
  const arriveBy =
    value.arriverPar === true || value.arriverPar === 'true' || value.arriverPar === '1';
  return !arriveBy || value.heure !== undefined;
};

const arrivalRefine = {
  message: 'heure est requis quand arriverPar vaut true',
  path: ['heure'],
};

export const itineraireInput = z
  .object(itineraireFields)
  .refine(requireHeureForArrival, arrivalRefine);

export const briefTrajetInput = z
  .object(itineraireFields)
  .omit({ limite: true })
  .refine(requireHeureForArrival, arrivalRefine);

export const derniersDepartsInput = z.object({
  station: optionalText(100).describe(
    'Nom de la station ou de l’arrêt, ex. "Châtelet", "Gare du Nord".',
  ),
  ligne: optionalText(50)
    .optional()
    .describe('Filtre optionnel sur une ligne, ex. "M1", "RER A", "Bus 38".'),
  direction: optionalText(100)
    .optional()
    .describe('Filtre optionnel partiel sur la direction ou la destination.'),
  date: dateTimeText
    .optional()
    .describe(
      'Début de la recherche (soirée par défaut : aujourd’hui 20:00, ou maintenant si plus tard). YYYY-MM-DD seul = 20:00 heure de Paris ce jour-là.',
    ),
  limite: limit(50, 15).describe('Nombre maximum de derniers départs (1 à 50, défaut 15).'),
});

export const arretsLigneInput = z.object({
  ligne: optionalText(50).describe(
    'Ligne à inspecter, ex. "M1", "RER A", "Bus 38", "T3a" ou "line:IDFM:C01371".',
  ),
});

export const departsProchesInput = z.object({
  lat: z.coerce.number().min(-90).max(90).describe('Latitude WGS84 (ex. 48.8584).'),
  lon: z.coerce.number().min(-180).max(180).describe('Longitude WGS84 (ex. 2.3470).'),
  rayon: z.coerce
    .number()
    .int()
    .min(50)
    .max(1500)
    .default(400)
    .describe('Rayon de recherche en mètres (50 à 1500, défaut 400).'),
  ligne: optionalText(50)
    .optional()
    .describe('Filtre optionnel sur une ligne, ex. "M1", "RER A", "Bus 38".'),
  limite: limit(30, 8).describe('Nombre maximum de passages (1 à 30, défaut 8).'),
});

export const velibProchesInput = z.object({
  lat: z.coerce.number().min(-90).max(90).describe('Latitude WGS84 (ex. 48.8584).'),
  lon: z.coerce.number().min(-180).max(180).describe('Longitude WGS84 (ex. 2.3470).'),
  rayon: z.coerce
    .number()
    .int()
    .min(50)
    .max(1500)
    .default(400)
    .describe('Rayon de recherche en mètres (50 à 1500, défaut 400).'),
  besoin: z
    .enum(['tous', 'velos', 'bornes'])
    .default('tous')
    .describe(
      'Filtre : tous, velos (station où l’on peut prendre un vélo) ou bornes (station où l’on peut en déposer un).',
    ),
  limite: limit(30, 8).describe('Nombre maximum de stations (1 à 30, défaut 8).'),
});

export type RechercherLieuInput = z.infer<typeof rechercherLieuInput>;
export type EtatTraficInput = z.infer<typeof etatTraficInput>;
export type EtatLigneInput = z.infer<typeof etatLigneInput>;
export type ProchainsPassagesInput = z.infer<typeof prochainsPassagesInput>;
export type HorairesInput = z.infer<typeof horairesInput>;
export type ItineraireInput = z.infer<typeof itineraireInput>;
export type BriefTrajetInput = z.infer<typeof briefTrajetInput>;
export type DerniersDepartsInput = z.infer<typeof derniersDepartsInput>;
export type ArretsLigneInput = z.infer<typeof arretsLigneInput>;
export type DepartsProchesInput = z.infer<typeof departsProchesInput>;
export type VelibProchesInput = z.infer<typeof velibProchesInput>;
