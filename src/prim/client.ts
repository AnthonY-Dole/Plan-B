import type { z } from 'zod';
import { MemoryCache } from '../lib/cache.js';
import { AppError } from '../lib/errors.js';
import type { Logger } from '../lib/logger.js';
import { parseUpstreamError } from './schemas.js';

export type QueryValue = string | string[] | undefined;

export interface PrimClientOptions {
  apiKey: string;
  baseUrl: string;
  timeoutMs: number;
  cacheTtlMs: number;
  fetch?: typeof fetch;
  logger?: Logger;
  cache?: MemoryCache;
  /** Injecté pour les tests ; par défaut Date.now. */
  now?: () => number;
}

export interface PrimRequestOptions {
  cacheTtlMs?: number;
}

/** Client HTTP des API PRIM : authentification, timeout, cache TTL et validation zod. */
export class PrimClient {
  private readonly fetchImpl: typeof fetch;
  private readonly logger?: Logger;
  private readonly cache: MemoryCache;
  private readonly inflight = new Map<string, Promise<unknown>>();
  private readonly now: () => number;

  constructor(private readonly options: PrimClientOptions) {
    this.fetchImpl = options.fetch ?? fetch;
    this.logger = options.logger;
    this.now = options.now ?? Date.now;
    this.cache = options.cache ?? new MemoryCache(this.now);
  }

  async get<T>(
    path: string,
    params: Record<string, QueryValue> | undefined,
    schema: z.ZodType<T>,
    requestOptions: PrimRequestOptions = {},
  ): Promise<T> {
    const url = new URL(`${this.options.baseUrl}${path}`);
    for (const [key, value] of Object.entries(params ?? {})) {
      if (value === undefined) continue;
      if (Array.isArray(value)) {
        for (const item of value) url.searchParams.append(key, item);
      } else {
        url.searchParams.set(key, value);
      }
    }

    const cacheTtlMs = requestOptions.cacheTtlMs ?? this.options.cacheTtlMs;
    // L'URL (sans clé API) identifie la requête ; le cache est invalidé par TTL.
    const cacheKey = url.toString();
    const cached = this.cache.get<T>(cacheKey);
    if (cached !== undefined) {
      this.logger?.debug('PRIM cache hit', { path });
      return cached;
    }

    // Mutualise les appels concurrents identiques pour ne pas consommer deux fois le quota PRIM.
    const inflight = this.inflight.get(cacheKey) as Promise<T> | undefined;
    if (inflight) {
      this.logger?.debug('PRIM requête mutualisée', { path });
      return inflight;
    }
    const request = this.fetchAndValidate<T>(url, path, schema, cacheTtlMs).finally(() => {
      this.inflight.delete(cacheKey);
    });
    this.inflight.set(cacheKey, request);
    return request;
  }

  private async fetchAndValidate<T>(
    url: URL,
    path: string,
    schema: z.ZodType<T>,
    cacheTtlMs: number,
  ): Promise<T> {
    const startedAt = this.now();
    let response: Response;
    try {
      response = await this.fetchImpl(url, {
        method: 'GET',
        headers: { apikey: this.options.apiKey, Accept: 'application/json' },
        signal: AbortSignal.timeout(this.options.timeoutMs),
      });
    } catch (error) {
      this.logger?.warn('PRIM requête échouée', {
        path,
        durationMs: this.now() - startedAt,
        error: error instanceof Error ? error.name : 'unknown',
      });
      if (
        error instanceof Error &&
        (error.name === 'TimeoutError' || error.name === 'AbortError')
      ) {
        throw new AppError(
          'UPSTREAM_TIMEOUT',
          `L'API PRIM n'a pas répondu en ${this.options.timeoutMs} ms. Réessayez plus tard.`,
        );
      }
      throw new AppError('UPSTREAM_UNAVAILABLE', "Impossible de joindre l'API PRIM.");
    }

    if (!response.ok) {
      const rawBody = await response.text().catch(() => '');
      let parsedBody: unknown;
      try {
        parsedBody = rawBody ? JSON.parse(rawBody) : undefined;
      } catch {
        parsedBody = undefined;
      }
      const upstream = parseUpstreamError(parsedBody);
      this.logger?.warn('PRIM réponse en erreur', {
        path,
        status: response.status,
        upstreamErrorId: upstream.id,
        durationMs: this.now() - startedAt,
      });
      throw this.mapHttpError(response.status, upstream);
    }

    const rawBody = await response.text();
    this.logger?.info('PRIM appel effectué', {
      path,
      status: response.status,
      durationMs: this.now() - startedAt,
    });

    let json: unknown;
    try {
      json = JSON.parse(rawBody);
    } catch {
      throw new AppError('UPSTREAM_BAD_RESPONSE', "L'API PRIM a renvoyé une réponse non JSON.", {
        path,
      });
    }

    const parsed = schema.safeParse(json);
    if (!parsed.success) {
      const issues = parsed.error.issues.slice(0, 5).map((issue) => ({
        champ: issue.path.join('.'),
        message: issue.message,
      }));
      this.logger?.error('PRIM réponse invalide', { path, issues });
      throw new AppError(
        'UPSTREAM_BAD_RESPONSE',
        "La réponse de l'API PRIM ne correspond pas au format attendu.",
        { path, issues },
      );
    }

    this.cache.set(url.toString(), parsed.data, cacheTtlMs);
    return parsed.data;
  }

  private mapHttpError(status: number, upstream: { id?: string; message?: string }): AppError {
    const details = {
      upstreamStatus: status,
      ...(upstream.id ? { upstreamErrorId: upstream.id } : {}),
      ...(upstream.message ? { upstreamMessage: upstream.message } : {}),
    };
    if (status === 401 || status === 403) {
      return new AppError(
        'UPSTREAM_REJECTED',
        `PRIM a refusé la clé API (${status}). Vérifiez PRIM_API_KEY et que la clé est bien abonnée à cette API.`,
        details,
      );
    }
    if (status === 429) {
      return new AppError(
        'UPSTREAM_RATE_LIMITED',
        'Quota PRIM atteint (5 requêtes/s ou 1 000 requêtes/jour). Réessayez plus tard.',
        details,
      );
    }
    if (status >= 500) {
      return new AppError(
        'UPSTREAM_UNAVAILABLE',
        "L'API PRIM est temporairement indisponible.",
        details,
      );
    }
    return new AppError(
      'UPSTREAM_REJECTED',
      `L'API PRIM a rejeté la requête (${status})${upstream.id ? ` : ${upstream.id}` : ''}.`,
      details,
    );
  }
}
