import { describe, expect, it } from 'vitest';
import { AppError } from '../../src/lib/errors.js';
import {
  fromNavitiaDateTime,
  normalizeText,
  parseUserDateTime,
  toNavitiaDateTime,
  toParisIso,
} from '../../src/lib/time.js';

describe('time — conversions Paris', () => {
  it('formate une date en ISO avec l’heure de Paris (hiver et été)', () => {
    expect(toParisIso(new Date('2026-01-15T10:00:00Z'))).toBe('2026-01-15T11:00:00+01:00');
    expect(toParisIso(new Date('2026-07-15T10:00:00Z'))).toBe('2026-07-15T12:00:00+02:00');
  });

  it('gère les changements d’heure', () => {
    expect(toParisIso(new Date('2026-03-29T00:59:59Z'))).toBe('2026-03-29T01:59:59+01:00');
    expect(toParisIso(new Date('2026-03-29T01:00:00Z'))).toBe('2026-03-29T03:00:00+02:00');
    expect(toParisIso(new Date('2026-10-25T00:30:00Z'))).toBe('2026-10-25T02:30:00+02:00');
    expect(toParisIso(new Date('2026-10-25T01:30:00Z'))).toBe('2026-10-25T02:30:00+01:00');
  });

  it('convertit vers le format Navitia et inversement', () => {
    expect(toNavitiaDateTime(new Date('2026-01-15T10:00:00Z'))).toBe('20260115T110000');
    expect(toNavitiaDateTime(new Date('2026-07-15T10:00:00Z'))).toBe('20260715T120000');
    expect(fromNavitiaDateTime('20260115T110000')).toBe('2026-01-15T11:00:00+01:00');
    expect(fromNavitiaDateTime('20260715T120000')).toBe('2026-07-15T12:00:00+02:00');
    expect(fromNavitiaDateTime('20260329T030000')).toBe('2026-03-29T03:00:00+02:00');
    expect(fromNavitiaDateTime('20261025T030000')).toBe('2026-10-25T03:00:00+01:00');
    // Une valeur non reconnue est laissée telle quelle (ex. lastUpdate déjà en ISO).
    expect(fromNavitiaDateTime('2026-01-15T10:00:00Z')).toBe('2026-01-15T10:00:00Z');
    expect(fromNavitiaDateTime('minuit')).toBe('minuit');
  });
});

describe('time — parseUserDateTime', () => {
  const now = new Date('2026-01-15T10:00:00Z'); // 11:00 à Paris

  it('sans valeur, retourne maintenant', () => {
    expect(parseUserDateTime(undefined, now)).toBe(now);
  });

  it('HH:mm à venir aujourd’hui', () => {
    expect(toParisIso(parseUserDateTime('14:30', now))).toBe('2026-01-15T14:30:00+01:00');
  });

  it('HH:mm déjà passé : bascule au lendemain', () => {
    expect(toParisIso(parseUserDateTime('09:00', now))).toBe('2026-01-16T09:00:00+01:00');
    expect(toParisIso(parseUserDateTime('09:00', now, { rollForward: false }))).toBe(
      '2026-01-15T09:00:00+01:00',
    );
  });

  it('accepte YYYY-MM-DD, YYYY-MM-DDTHH:mm et YYYYMMDDTHHMMSS en heure de Paris', () => {
    expect(toParisIso(parseUserDateTime('2026-02-01', now))).toBe('2026-02-01T00:00:00+01:00');
    expect(toParisIso(parseUserDateTime('2026-01-15T14:30', now))).toBe(
      '2026-01-15T14:30:00+01:00',
    );
    expect(toParisIso(parseUserDateTime('20260715T120000', now))).toBe('2026-07-15T12:00:00+02:00');
    expect(toNavitiaDateTime(parseUserDateTime('2026-07-15T12:00', now))).toBe('20260715T120000');
  });

  it('respecte un fuseau explicite dans une date ISO', () => {
    expect(toParisIso(parseUserDateTime('2026-01-15T10:00:00Z', now))).toBe(
      '2026-01-15T11:00:00+01:00',
    );
    expect(toParisIso(parseUserDateTime('2026-01-15T10:00:00+01:00', now))).toBe(
      '2026-01-15T10:00:00+01:00',
    );
  });

  it('rejette les dates invalides avec une erreur de validation', () => {
    for (const value of ['25:00', '2026-13-01', '2026-02-30', '2026-01-15T25:00', 'demain']) {
      try {
        parseUserDateTime(value, now);
        expect.unreachable(`"${value}" aurait dû être rejeté`);
      } catch (error) {
        expect(error).toBeInstanceOf(AppError);
        expect((error as AppError).code).toBe('VALIDATION_ERROR');
      }
    }
  });
});

describe('normalizeText', () => {
  it('minuscule, retire accents et espaces superflus', () => {
    expect(normalizeText('  Château   de  Vincennes ')).toBe('chateau de vincennes');
    expect(normalizeText("RER A - L'Étoile")).toBe('rer a - l etoile');
  });
});
