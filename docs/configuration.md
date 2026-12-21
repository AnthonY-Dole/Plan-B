# Configuration

PlanB is configured with environment variables. Locally, `.env` is loaded automatically at startup with `process.loadEnvFile()`; variables already present in the environment take precedence. `.env` is git-ignored. On Vercel, set the same variables in the project settings.

| Variable          | Required | Default                                             | Description                                                                        |
| ----------------- | -------- | --------------------------------------------------- | ---------------------------------------------------------------------------------- |
| `PRIM_API_KEY`    | **Yes**  | —                                                   | PRIM token subscribed to the three APIs. Server-side only, never logged.           |
| `PORT`            | No       | `3000`                                              | HTTP port (1–65535). Ignored on Vercel.                                            |
| `PRIM_BASE_URL`   | No       | `https://prim.iledefrance-mobilites.fr/marketplace` | PRIM base URL (override for a proxy or mock).                                      |
| `PRIM_TIMEOUT_MS` | No       | `8000`                                              | Timeout per PRIM call in milliseconds (100–60000).                                 |
| `CACHE_TTL_MS`    | No       | `30000`                                             | In-memory cache TTL in milliseconds (`0` disables caching and request coalescing). |
| `LOG_LEVEL`       | No       | `info`                                              | `debug`, `info`, `warn` or `error`. Logs are JSON lines on stdout.                 |

Invalid configuration stops local startup with a clear `CONFIG_ERROR` message. On Vercel, a misconfigured function answers `500` with `CONFIG_ERROR` instead of crashing.

Logs contain method, path, status, duration and error codes; they never include the API key or request headers.
