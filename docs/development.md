# Development

## Scripts

| Command                           | Purpose                                                   |
| --------------------------------- | --------------------------------------------------------- |
| `npm run dev`                     | Development server with reload (`tsx watch src/index.ts`) |
| `npm run build`                   | Compile TypeScript to `dist/` (`tsconfig.build.json`)     |
| `npm start`                       | Run the production build (`node dist/index.js`)           |
| `npm run typecheck`               | Strict TypeScript check (`tsc --noEmit`)                  |
| `npm test`                        | Run the Vitest suite (142 tests, no PRIM key needed)      |
| `npm run test:watch`              | Tests in watch mode                                       |
| `npm run lint`                    | ESLint (flat config, TypeScript + Prettier)               |
| `npm run format` / `format:check` | Format / verify formatting with Prettier                  |
| `npm run check`                   | `typecheck` + `lint` + `test`                             |

## Project structure

```text
api/
  index.ts                      Vercel serverless entry point (Node listener via @hono/node-server)
vercel.json                     Rewrites all paths to /api
src/
  index.ts                      Node entry point (serve), loads .env and config
  app.ts                        Hono assembly: CORS, request logs, error handling, REST + /mcp
  config.ts                     zod validation of environment variables → Config
  lib/
    errors.ts                   AppError, codes/HTTP statuses, toHttpError
    logger.ts                   JSON logger with levels (debug/info/warn/error)
    cache.ts                    TTL MemoryCache with FIFO eviction
    time.ts                     Europe/Paris helpers, Navitia/ISO conversion, user date parsing
  prim/
    client.ts                   PrimClient: apikey, timeout, cache, in-flight coalescing, zod validation
    schemas.ts                  zod schemas for PRIM responses (SIRI, Navitia, disruptions bulk)
  schemas/
    transport.ts                zod input schemas for all 11 tools (shared by REST and MCP)
  services/
    transport.service.ts        Business logic: name resolution, PRIM calls, normalisation
  controllers/
    transport.controller.ts     Hono request validation → service call → JSON
  routes/
    rest.ts                     /health and /api/*
    mcp.ts                      Stateless Streamable HTTP MCP handler
  mcp/
    server.ts                   createMcpServer + registers the 11 tools
    tools/                      One file per tool + result.ts (JSON/error MCP results)
  http/
    validation.ts               parseInput: zod → AppError VALIDATION_ERROR (400)
tests/
  helpers/                      Fake PRIM fetch, synthetic fixtures, service/app setup
  unit/                         cache, config, time, PrimClient, TransportService
  integration/                  REST routes, MCP tools (in-memory), /mcp HTTP, serverless adapter
docs/                           Detailed documentation
```

Request flow: `route → controller (parseInput) → TransportService → PrimClient (cache, coalescing, PRIM, zod) → normalised response`. Errors travel as `AppError` to `onError` (REST) or `runTool` (MCP).

## Add an MCP tool

The layers are separate: input schemas, transport service, controllers, routes and MCP tools. To add `mon_outil`:

1. **Input schema** in `src/schemas/transport.ts`:

```ts
export const monOutilInput = z.object({
  station: z.string().trim().min(1).max(100),
  limite: z.coerce.number().int().min(1).max(10).default(3),
});
export type MonOutilInput = z.infer<typeof monOutilInput>;
```

2. **Business method** on `TransportService` in `src/services/transport.service.ts`. It receives the validated input, calls `this.client.get(path, params, zodSchema)` (auth, timeout, cache, coalescing and error mapping are handled by `PrimClient`) and returns a JSON-serialisable object. Add the upstream response schema to `src/prim/schemas.ts` if it is a new API.

3. **MCP tool** in `src/mcp/tools/mon-outil.ts`:

```ts
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { monOutilInput } from '../../schemas/transport.js';
import type { TransportService } from '../../services/transport.service.js';
import { runTool } from './result.js';

export function registerMonOutilTool(server: McpServer, service: TransportService): void {
  server.registerTool(
    'mon_outil',
    {
      title: 'Short title',
      description:
        'Precise description for the model: purpose, parameters, response shape, JSON example.',
      inputSchema: monOutilInput,
    },
    runTool((args) => service.monOutil(args), undefined, 'mon_outil'),
  );
}
```

4. **Register it** in `src/mcp/server.ts` (import and call `registerMonOutilTool` inside `createMcpServer`).

5. **Optional REST endpoint**: add a controller method in `src/controllers/transport.controller.ts` (`parseInput(schema, c.req.query())` then `c.json(await service.monOutil(...))`) and a route in `src/routes/rest.ts`.

6. **Tests**: service unit tests in `tests/unit/transport-service.test.ts`, fixtures/handlers in `tests/helpers/fixtures.ts`, REST test in `tests/integration/rest.test.ts`, MCP test in `tests/integration/mcp-tools.test.ts`, then `npm run check`.

No other wiring is needed: the stateless MCP handler, Node server and Vercel entry point pick up the new tool automatically.

## Tests and quality

- **142 Vitest tests** in 9 files, all using a fake PRIM/open-data `fetch` (no key needed):
  - `tests/unit/cache.test.ts`, `config.test.ts`, `time.test.ts`, `prim-client.test.ts` (auth header, cache, concurrency coalescing, timeouts, 401/429/5xx mapping, invalid JSON/schema), `transport-service.test.ts` (line heuristics, all 11 tools, Vélib' estimates and stations, real SIRI shapes, pagination, stale departures, Navitia error mapping, itinerary alerts/options, last departures, line stops, nearby stops, favorites);
  - `tests/integration/rest.test.ts` (all endpoints, 400 validation, 404, 429→503, 401→502, CORS);
  - `tests/integration/mcp-tools.test.ts` (MCP SDK client ↔ server in memory, 11 tools, `isError` cases, zod validation);
  - `tests/integration/mcp-http.test.ts` (stateless `/mcp`: initialize, tools/list, tools/call, 405, 406);
  - `tests/integration/serverless.test.ts` (Node listener from `getRequestListener`, the exact Vercel entry mechanism, serving REST and MCP).
- **Strict TypeScript** (`strict`, `noUncheckedIndexedAccess`, `noUnusedLocals`, `verbatimModuleSyntax`, `NodeNext`), covering `src`, `api` and `tests`.
- **ESLint 10** (flat config, `typescript-eslint`, `consistent-type-imports`) and **Prettier**.
- The endpoints and MCP were also exercised live against PRIM with a real key; payload quirks discovered that way (SIRI `{ value }` arrays, stop-schedule pagination, `RapidTransit`/`LocalTrain` modes, past departures) are covered by unit tests.

## Security

- The PRIM key stays server-side. Never put it in a Shortcut, an MCP client, the repository or a public URL. `.env` is git-ignored.
- PlanB has **no authentication**. A public deployment lets anyone who knows the URL call the read-only endpoints and consume your PRIM quota. For a quick personal test this is usually fine; afterwards delete the deployment or put access control in front (Vercel Deployment Protection, OAuth proxy, Cloudflare Access, Tailscale), or add your own auth middleware in `src/app.ts`.
- Logs are JSON lines (method, path, status, duration, error code) and never contain the API key or request headers.
- CORS is currently open (`*`) to simplify browser and Shortcut use; restrict it in `src/app.ts` if needed.
- `GET /health` does not call PRIM and consumes no quota.
