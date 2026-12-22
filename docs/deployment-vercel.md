# Deploy on Vercel

The repository is ready for Vercel:

- `api/index.ts` is the serverless entry point. It builds the Hono app and exports a Node listener built with `@hono/node-server`'s `getRequestListener`; a configuration error yields a `500 CONFIG_ERROR` JSON response instead of a crash.
- `vercel.json` rewrites every path (`/mcp`, `/api/*`, `/health`) to that single function. No framework preset or custom build command is required.
- The MCP transport is stateless, so it works on serverless functions without sticky sessions.

## Option A — Dashboard (recommended)

1. Create a Git repository on GitHub/GitLab and push this project:

   ```bash
   git add -A
   git commit -m "Initial commit: PlanB MCP server and REST API"
   git branch -M main
   git remote add origin git@github.com:<you>/planb.git
   git push -u origin main
   ```

2. In Vercel: **Add New… → Project → Import** your repository.
3. Framework Preset: **Other** or **Hono** (both work). Root Directory: `./`. Build Command / Output Directory: leave defaults (Vercel installs dependencies and compiles `api/index.ts`; the `npm run build` script is harmless).
4. In **Environment Variables**, add for Production (and Preview if wanted):
   - `PRIM_API_KEY` = your token (required)
   - optionally `PRIM_TIMEOUT_MS`, `CACHE_TTL_MS`, `LOG_LEVEL`
   - do **not** set `PORT` (Vercel manages it).
5. Click **Deploy**. Your URL is `https://<your-project>.vercel.app`:
   - MCP: `https://<your-project>.vercel.app/mcp`
   - REST: `https://<your-project>.vercel.app/api/...`
   - Health: `https://<your-project>.vercel.app/health`

Then add `https://<your-project>.vercel.app/mcp` as a custom connector in Claude: see [mcp.md](mcp.md).

## Option B — Vercel CLI

```bash
npm install -g vercel
vercel login
vercel          # preview deployment, link the project, set env vars when prompted
vercel env add PRIM_API_KEY production
vercel --prod   # production deployment
```

`.vercel/` is git-ignored.

## Troubleshooting Claude connector

- Opening `https://<your-project>.vercel.app/mcp` in a browser shows `Method Not Allowed: use POST on /mcp` — this is normal, MCP uses POST.
- If Claude fails to connect and `curl https://<your-project>.vercel.app/health` returns a `302` redirect to `vercel.com/sso-api` or a `401 {"error":{"message":"Protected deployment"}}`, **Deployment Protection** is blocking Anthropic's servers. In Vercel: Project → Settings → Deployment Protection → disable **Vercel Authentication** (or set protection to Preview only) for Production, then redeploy.
- Use the **production domain** shown in Project → Overview → Domains (e.g. `https://plan-xxxx.vercel.app/mcp`), not the hashed deployment URL (`plan-<hash>-<team>.vercel.app`) if protection remains enabled on preview deployments.
- Make sure `PRIM_API_KEY` is set for the Production environment, then redeploy.

## Serverless notes

- **Cache**: `CACHE_TTL_MS` and in-flight request coalescing live in each warm function instance. Cold instances start empty; it is best-effort quota protection, not shared storage.
- **Cold starts**: a few hundred milliseconds; PRIM calls themselves dominate latency.
- **Function duration**: if PRIM calls routinely take long, lower `PRIM_TIMEOUT_MS` (e.g. `5000`) so the function always answers before the platform timeout. You can also raise the limit in the Vercel project settings.
- **Logs**: JSON log lines appear in Vercel → Project → Logs (Runtime Logs). The API key and request headers are never logged.
- **Region**: choose a region close to Paris (e.g. `cdg1`) for lower latency to PRIM.
- **Security**: the deployment is public and unauthenticated. Anyone with the URL can query the read-only tools and consume your PRIM quota. Delete the project after testing or put access control in front of it (Vercel Deployment Protection, OAuth proxy, Cloudflare Access, Tailscale).
