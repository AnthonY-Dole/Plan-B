import { vi } from 'vitest';

export interface PrimCall {
  path: string;
  params: URLSearchParams;
  headers: Record<string, string>;
}

export type PrimHandler = (
  url: URL,
  call: PrimCall,
) => unknown | Response | Promise<unknown | Response>;

export function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

/** Fetch factice des API PRIM : route par chemin (décodé, sans le préfixe /marketplace). */
export function createFakePrim(handlers: Record<string, PrimHandler>) {
  const calls: PrimCall[] = [];
  const fetchImpl = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
    const rawUrl = input instanceof Request ? input.url : String(input);
    const url = new URL(rawUrl);
    const prefix = '/marketplace';
    const rawPath =
      url.hostname === 'data.iledefrance-mobilites.fr'
        ? '/ods/arrets'
        : url.hostname === 'opendata.paris.fr'
          ? '/ods/velib'
          : url.pathname.startsWith(prefix)
            ? url.pathname.slice(prefix.length)
            : url.pathname;
    const path = decodeURIComponent(rawPath);
    const headers = Object.fromEntries(new Headers(init?.headers).entries());
    const call: PrimCall = { path, params: url.searchParams, headers };
    calls.push(call);

    const handler = handlers[path];
    if (!handler) {
      return jsonResponse(
        { error: { id: 'unhandled', message: `Aucun handler pour ${path}` } },
        404,
      );
    }
    const result = await handler(url, call);
    return result instanceof Response ? result : jsonResponse(result);
  });

  return { fetch: fetchImpl as unknown as typeof fetch, calls, fetchMock: fetchImpl };
}
