import { describe, expect, it } from 'vitest';
import { loadConfig } from '../../src/config.js';
import { AppError } from '../../src/lib/errors.js';

describe('loadConfig', () => {
  it('applique des valeurs par défaut raisonnables', () => {
    const config = loadConfig({ PRIM_API_KEY: '  ma-cle  ' });
    expect(config).toEqual({
      primApiKey: 'ma-cle',
      port: 3000,
      primBaseUrl: 'https://prim.iledefrance-mobilites.fr/marketplace',
      primTimeoutMs: 8000,
      cacheTtlMs: 30000,
      logLevel: 'info',
    });
  });

  it('lit les variables surchargées et retire le slash final de l’URL', () => {
    const config = loadConfig({
      PRIM_API_KEY: 'cle',
      PORT: '8080',
      PRIM_BASE_URL: 'https://exemple.test/marketplace/',
      PRIM_TIMEOUT_MS: '3000',
      CACHE_TTL_MS: '0',
      LOG_LEVEL: 'debug',
    });
    expect(config.port).toBe(8080);
    expect(config.primBaseUrl).toBe('https://exemple.test/marketplace');
    expect(config.primTimeoutMs).toBe(3000);
    expect(config.cacheTtlMs).toBe(0);
    expect(config.logLevel).toBe('debug');
  });

  it('lit les favoris optionnels HOME_PLACE et WORK_PLACE', () => {
    const config = loadConfig({
      PRIM_API_KEY: 'cle',
      HOME_PLACE: '  Châtelet  ',
      WORK_PLACE: 'La Défense',
    });
    expect(config.homePlace).toBe('Châtelet');
    expect(config.workPlace).toBe('La Défense');
    const empty = loadConfig({ PRIM_API_KEY: 'cle', HOME_PLACE: '   ' });
    expect(empty.homePlace).toBeUndefined();
    expect(empty.workPlace).toBeUndefined();
  });

  it('refuse une clé API absente ou vide', () => {
    for (const env of [{}, { PRIM_API_KEY: '   ' }]) {
      try {
        loadConfig(env);
        expect.unreachable('loadConfig aurait dû échouer');
      } catch (error) {
        expect(error).toBeInstanceOf(AppError);
        expect((error as AppError).code).toBe('CONFIG_ERROR');
        expect((error as AppError).message).toContain('PRIM_API_KEY');
      }
    }
  });

  it('refuse les valeurs invalides', () => {
    const invalidEnvs = [
      { PRIM_API_KEY: 'cle', PORT: '70000' },
      { PRIM_API_KEY: 'cle', PORT: 'abc' },
      { PRIM_API_KEY: 'cle', PRIM_BASE_URL: 'pas-une-url' },
      { PRIM_API_KEY: 'cle', LOG_LEVEL: 'trace' },
      { PRIM_API_KEY: 'cle', PRIM_TIMEOUT_MS: '10' },
      { PRIM_API_KEY: 'cle', CACHE_TTL_MS: '-1' },
    ];
    for (const env of invalidEnvs) {
      expect(() => loadConfig(env)).toThrowError(AppError);
    }
  });
});
