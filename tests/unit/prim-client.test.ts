import { describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import { AppError } from '../../src/lib/errors.js';
import { createLogger } from '../../src/lib/logger.js';
import { PrimClient } from '../../src/prim/client.js';
import { createFakePrim, jsonResponse } from '../helpers/fake-prim.js';

const schema = z.unknown();

async function catchAppError(promise: Promise<unknown>): Promise<AppError> {
  try {
    await promise;
  } catch (error) {
    expect(error).toBeInstanceOf(AppError);
    return error as AppError;
  }
  throw new Error('La promesse aurait dû échouer');
}

function makeClient(
  handlers: Record<string, (url: URL) => unknown | Response | Promise<unknown | Response>>,
  options: {
    now?: () => number;
    ttl?: number;
    timeoutMs?: number;
    logs?: string[];
    apiKey?: string;
  } = {},
) {
  const fake = createFakePrim(handlers);
  const logs = options.logs ?? [];
  const logger = createLogger('debug', {}, (line) => logs.push(line));
  const client = new PrimClient({
    apiKey: options.apiKey ?? 'cle-secrete',
    baseUrl: 'https://prim.test/marketplace',
    timeoutMs: options.timeoutMs ?? 1000,
    cacheTtlMs: options.ttl ?? 1000,
    fetch: fake.fetch,
    logger,
    now: options.now,
  });
  return { client, fake, logs };
}

describe('PrimClient', () => {
  it('envoie la clé dans l’en-tête apikey, transmet les paramètres et valide la réponse', async () => {
    const { client, fake, logs } = makeClient({
      '/test': () => ({ ok: true }),
    });
    const data = await client.get(
      '/test',
      { q: 'Châtelet', 'type[]': ['stop_area', 'stop_point'], vide: undefined },
      schema,
    );
    expect(data).toEqual({ ok: true });
    expect(fake.calls).toHaveLength(1);
    const call = fake.calls[0]!;
    expect(call.headers.apikey).toBe('cle-secrete');
    expect(call.headers.accept).toBe('application/json');
    expect(call.params.get('q')).toBe('Châtelet');
    expect(call.params.getAll('type[]')).toEqual(['stop_area', 'stop_point']);
    expect(call.params.has('vide')).toBe(false);
    // La clé ne doit jamais apparaître dans les logs.
    expect(logs.join('\n')).not.toContain('cle-secrete');
  });

  it('sert les requêtes identiques depuis le cache jusqu’à expiration, sans bloquer les autres', async () => {
    let now = 1000;
    const { client, fake } = makeClient(
      { '/test': (url) => ({ q: url.searchParams.get('q') }) },
      { now: () => now },
    );
    expect(await client.get('/test', { q: 'a' }, schema)).toEqual({ q: 'a' });
    expect(await client.get('/test', { q: 'a' }, schema)).toEqual({ q: 'a' });
    expect(fake.calls).toHaveLength(1);
    expect(await client.get('/test', { q: 'b' }, schema)).toEqual({ q: 'b' });
    expect(fake.calls).toHaveLength(2);
    now = 2000;
    await client.get('/test', { q: 'a' }, schema);
    expect(fake.calls).toHaveLength(3);
  });

  it('désactive le cache avec un TTL nul', async () => {
    const { client, fake } = makeClient({ '/test': () => ({ ok: true }) }, { ttl: 0 });
    await client.get('/test', undefined, schema);
    await client.get('/test', undefined, schema);
    expect(fake.calls).toHaveLength(2);
  });

  it('mutualise les requêtes concurrentes identiques et libère après échec', async () => {
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    let fail = false;
    const { client, fake } = makeClient(
      {
        '/test': async (url) => {
          await gate;
          if (fail) return jsonResponse({ error: { id: 'boom' } }, 500);
          return { q: url.searchParams.get('q') };
        },
      },
      { ttl: 0 },
    );
    const first = client.get('/test', { q: 'a' }, schema);
    const second = client.get('/test', { q: 'a' }, schema);
    release();
    expect(await Promise.all([first, second])).toEqual([{ q: 'a' }, { q: 'a' }]);
    expect(fake.calls).toHaveLength(1);

    // Une fois terminée, la requête n'est plus dans le cache (TTL 0) ni dans les requêtes en cours.
    await client.get('/test', { q: 'a' }, schema);
    expect(fake.calls).toHaveLength(2);

    // Un échec n'est pas mémorisé : l'appel suivant retente.
    fail = true;
    expect((await catchAppError(client.get('/test', { q: 'b' }, schema))).code).toBe(
      'UPSTREAM_UNAVAILABLE',
    );
    fail = false;
    expect(await client.get('/test', { q: 'b' }, schema)).toEqual({ q: 'b' });
  });

  it('mappe 401/403 en UPSTREAM_REJECTED avec un message sur la clé et les abonnements', async () => {
    for (const status of [401, 403]) {
      const { client } = makeClient({
        '/test': () => jsonResponse({ error: { id: 'unauthorized' } }, status),
      });
      const error = await catchAppError(client.get('/test', undefined, schema));
      expect(error.code).toBe('UPSTREAM_REJECTED');
      expect(error.status).toBe(502);
      expect(error.message).toContain('PRIM_API_KEY');
      expect(error.message).toContain('abonnée');
      expect(error.details).toMatchObject({ upstreamStatus: status });
    }
  });

  it('mappe 429 en UPSTREAM_RATE_LIMITED (503)', async () => {
    const { client } = makeClient({
      '/test': () => new Response('quota', { status: 429 }),
    });
    const error = await catchAppError(client.get('/test', undefined, schema));
    expect(error.code).toBe('UPSTREAM_RATE_LIMITED');
    expect(error.status).toBe(503);
    expect(error.message).toContain('Quota');
  });

  it('mappe 5xx en UPSTREAM_UNAVAILABLE (502)', async () => {
    const { client } = makeClient({
      '/test': () => new Response('boom', { status: 503 }),
    });
    const error = await catchAppError(client.get('/test', undefined, schema));
    expect(error.code).toBe('UPSTREAM_UNAVAILABLE');
    expect(error.status).toBe(502);
  });

  it('conserve l’identifiant d’erreur Navitia pour les 4xx', async () => {
    const { client } = makeClient({
      '/test': () => jsonResponse({ error: { id: 'no_solution', message: 'pas de trajet' } }, 400),
    });
    const error = await catchAppError(client.get('/test', undefined, schema));
    expect(error.code).toBe('UPSTREAM_REJECTED');
    expect(error.details).toMatchObject({
      upstreamStatus: 400,
      upstreamErrorId: 'no_solution',
      upstreamMessage: 'pas de trajet',
    });
  });

  it('mappe un timeout et une panne réseau', async () => {
    const timeoutClient = makeClient({
      '/test': () => Promise.reject(Object.assign(new Error('timeout'), { name: 'TimeoutError' })),
    });
    const timeoutError = await catchAppError(timeoutClient.client.get('/test', undefined, schema));
    expect(timeoutError.code).toBe('UPSTREAM_TIMEOUT');
    expect(timeoutError.status).toBe(504);

    const networkClient = makeClient({
      '/test': () => Promise.reject(new TypeError('fetch failed')),
    });
    const networkError = await catchAppError(networkClient.client.get('/test', undefined, schema));
    expect(networkError.code).toBe('UPSTREAM_UNAVAILABLE');
    expect(networkError.status).toBe(502);
  });

  it('rejette une réponse non JSON ou non conforme au schéma', async () => {
    const notJson = makeClient({ '/test': () => new Response('<html>', { status: 200 }) });
    const notJsonError = await catchAppError(notJson.client.get('/test', undefined, schema));
    expect(notJsonError.code).toBe('UPSTREAM_BAD_RESPONSE');

    const fake = createFakePrim({ '/test': () => ({ disruptions: 'pas-un-tableau' }) });
    const { disruptionsResponseSchema } = await import('../../src/prim/schemas.js');
    const client = new PrimClient({
      apiKey: 'cle',
      baseUrl: 'https://prim.test/marketplace',
      timeoutMs: 1000,
      cacheTtlMs: 0,
      fetch: fake.fetch,
    });
    const schemaError = await catchAppError(
      client.get('/test', undefined, disruptionsResponseSchema),
    );
    expect(schemaError.code).toBe('UPSTREAM_BAD_RESPONSE');
    expect(schemaError.status).toBe(502);
    expect(Array.isArray(schemaError.details?.issues)).toBe(true);
  });

  it('utilise AbortSignal.timeout avec le délai configuré', async () => {
    const spy = vi.spyOn(AbortSignal, 'timeout');
    const { client } = makeClient({ '/test': () => ({ ok: true }) }, { timeoutMs: 1234 });
    await client.get('/test', undefined, schema);
    expect(spy).toHaveBeenCalledWith(1234);
    spy.mockRestore();
  });
});
