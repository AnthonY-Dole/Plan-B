import { AppError } from './errors.js';

export const PARIS_TZ = 'Europe/Paris';

const PARTS_FORMATTER = new Intl.DateTimeFormat('en-GB', {
  timeZone: PARIS_TZ,
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
  hourCycle: 'h23',
});

interface ParisParts {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
  second: number;
}

export function parisParts(date: Date): ParisParts {
  const parts: Record<string, number> = {};
  for (const part of PARTS_FORMATTER.formatToParts(date)) {
    if (part.type !== 'literal') parts[part.type] = Number(part.value);
  }
  return {
    year: parts.year ?? 0,
    month: parts.month ?? 0,
    day: parts.day ?? 0,
    hour: parts.hour ?? 0,
    minute: parts.minute ?? 0,
    second: parts.second ?? 0,
  };
}

/** Décalage de Paris par rapport à UTC en minutes (+60 en hiver, +120 en été). */
export function parisOffsetMinutes(date: Date): number {
  const p = parisParts(date);
  const asUtc = Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second);
  return Math.round((asUtc - date.getTime()) / 60000);
}

const pad = (value: number, size = 2) => String(value).padStart(size, '0');

function formatOffset(offsetMinutes: number): string {
  const sign = offsetMinutes < 0 ? '-' : '+';
  const abs = Math.abs(offsetMinutes);
  return `${sign}${pad(Math.floor(abs / 60))}:${pad(abs % 60)}`;
}

function formatIsoWithOffset(date: Date, offsetMinutes: number): string {
  const local = new Date(date.getTime() + offsetMinutes * 60000);
  return (
    `${local.getUTCFullYear()}-${pad(local.getUTCMonth() + 1)}-${pad(local.getUTCDate())}` +
    `T${pad(local.getUTCHours())}:${pad(local.getUTCMinutes())}:${pad(local.getUTCSeconds())}` +
    formatOffset(offsetMinutes)
  );
}

/** Date → ISO 8601 avec l'heure locale de Paris et son décalage, ex. 2026-01-15T11:00:00+01:00. */
export function toParisIso(date: Date): string {
  return formatIsoWithOffset(date, parisOffsetMinutes(date));
}

/** Date → format attendu par Navitia/PRIM en heure locale de Paris : YYYYMMDDTHHMMSS. */
export function toNavitiaDateTime(date: Date): string {
  const p = parisParts(date);
  return `${p.year}${pad(p.month)}${pad(p.day)}T${pad(p.hour)}${pad(p.minute)}${pad(p.second)}`;
}

/** Heure locale naïve Paris (YYYYMMDDTHHMMSS) → ISO 8601 avec décalage. */
export function fromNavitiaDateTime(value: string): string {
  const match = /^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})$/.exec(value);
  if (!match) return value;
  const [, y, mo, d, h, mi, s] = match.map(Number) as [
    number,
    number,
    number,
    number,
    number,
    number,
    number,
  ];
  return toParisIso(parisWallTimeToDate(y, mo, d, h, mi, s));
}

function parisWallTimeToDate(
  year: number,
  month: number,
  day: number,
  hour: number,
  minute: number,
  second: number,
): Date {
  const guess = Date.UTC(year, month - 1, day, hour, minute, second);
  // Deux passes : la première approxime l'offset, la seconde corrige autour des changements d'heure.
  const firstOffset = parisOffsetMinutes(new Date(guess));
  const approx = new Date(guess - firstOffset * 60000);
  const finalOffset = parisOffsetMinutes(approx);
  return new Date(guess - finalOffset * 60000);
}

function validWallTime(
  year: number,
  month: number,
  day: number,
  hour: number,
  minute: number,
  second: number,
): boolean {
  if (month < 1 || month > 12 || hour > 23 || minute > 59 || second > 59) return false;
  const probe = new Date(Date.UTC(year, month - 1, day));
  return (
    probe.getUTCFullYear() === year &&
    probe.getUTCMonth() === month - 1 &&
    probe.getUTCDate() === day
  );
}

function invalidDate(value: string): AppError {
  return new AppError(
    'VALIDATION_ERROR',
    `Date ou heure invalide : "${value}". Formats acceptés : HH:mm, YYYY-MM-DD, YYYY-MM-DDTHH:mm, ISO 8601 avec fuseau, YYYYMMDDTHHMMSS.`,
  );
}

function assertValid(value: string, fields: [number, number, number, number, number, number]) {
  const [y, mo, d, h, mi, s] = fields;
  if (!validWallTime(y, mo, d, h, mi, s)) throw invalidDate(value);
}

export interface ParseDateTimeOptions {
  /** Si l'heure locale demandée est déjà passée, prends la occurrence suivante (défaut : true). */
  rollForward?: boolean;
}

/**
 * Convertit une date/heure utilisateur en Date.
 * Sans fuseau explicite, l'heure est interprétée en heure locale de Paris.
 */
export function parseUserDateTime(
  value: string | undefined,
  now: Date,
  options: ParseDateTimeOptions = {},
): Date {
  if (value === undefined) return now;
  const input = value.trim();
  const rollForward = options.rollForward ?? true;
  const nowParts = parisParts(now);

  const nextOccurrence = (date: Date): Date => {
    if (!rollForward || date.getTime() > now.getTime()) return date;
    const p = parisParts(date);
    const tomorrow = new Date(Date.UTC(p.year, p.month - 1, p.day + 1));
    return parisWallTimeToDate(
      tomorrow.getUTCFullYear(),
      tomorrow.getUTCMonth() + 1,
      tomorrow.getUTCDate(),
      p.hour,
      p.minute,
      p.second,
    );
  };

  let match = /^(\d{1,2}):(\d{2})$/.exec(input);
  if (match) {
    const [h, mi] = [Number(match[1]), Number(match[2])];
    assertValid(input, [nowParts.year, nowParts.month, nowParts.day, h, mi, 0]);
    return nextOccurrence(
      parisWallTimeToDate(nowParts.year, nowParts.month, nowParts.day, h, mi, 0),
    );
  }

  match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(input);
  if (match) {
    const [y, mo, d] = [Number(match[1]), Number(match[2]), Number(match[3])];
    assertValid(input, [y, mo, d, 0, 0, 0]);
    return nextOccurrence(parisWallTimeToDate(y, mo, d, 0, 0, 0));
  }

  match = /^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})(?::(\d{2}))?$/.exec(input);
  if (match) {
    const fields: [number, number, number, number, number, number] = [
      Number(match[1]),
      Number(match[2]),
      Number(match[3]),
      Number(match[4]),
      Number(match[5]),
      Number(match[6] ?? 0),
    ];
    assertValid(input, fields);
    return nextOccurrence(parisWallTimeToDate(...fields));
  }

  match = /^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})$/.exec(input);
  if (match) {
    const fields: [number, number, number, number, number, number] = [
      Number(match[1]),
      Number(match[2]),
      Number(match[3]),
      Number(match[4]),
      Number(match[5]),
      Number(match[6]),
    ];
    assertValid(input, fields);
    return nextOccurrence(parisWallTimeToDate(...fields));
  }

  // ISO 8601 avec fuseau explicite (Z ou ±HH:mm).
  if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:?\d{2})$/.test(input)) {
    const date = new Date(input);
    if (!Number.isNaN(date.getTime())) return date;
  }

  throw invalidDate(value);
}

/** Normalise une chaîne pour comparaison : minuscules, sans accents, espaces réduits. */
export function normalizeText(value: string): string {
  return value
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[’']/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}
