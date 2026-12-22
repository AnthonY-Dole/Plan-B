# PlanB

MCP server + REST API for public transport in Île-de-France (metro, RER, train, tram, bus), powered by the official **PRIM APIs** of Île-de-France Mobilités.

It gives Claude (web, desktop, iPhone), Claude Code and any MCP client 11 tools: place search, traffic status, line status, real-time next departures, timetables, last departures of the evening, journey planning with disruption alerts, a one-call trip brief, line stops, nearby departures and Vélib' stations. The same features are available as a REST API for iOS Shortcuts and scripts.

> Unofficial project, not affiliated with Île-de-France Mobilités, RATP or SNCF. Data is provided under the [Licence Mobilité](https://prim.iledefrance-mobilites.fr/).

## Install and run

Requirements: **Node.js ≥ 22** and npm.

```bash
git clone <your-repo-url> planb
cd planb
npm install
cp .env.example .env   # then set PRIM_API_KEY in .env
npm run dev
```

The server starts on `http://localhost:3000`:

- `http://localhost:3000/mcp` — MCP endpoint
- `http://localhost:3000/api/*` — REST API
- `http://localhost:3000/health` — health check

Test it:

```bash
curl "http://localhost:3000/api/prochains-passages?station=Ch%C3%A2telet&ligne=M1&limite=3"
```

## PRIM API key

1. Create a free account at <https://prim.iledefrance-mobilites.fr>.
2. Account menu → **Mes jetons d'authentification** → **API** → **Générer mon jeton**. Copy it (shown only once).
3. Subscribe the account to the three APIs (**S'abonner à l'API** on each API page or on <https://prim.iledefrance-mobilites.fr/fr/etat-des-api>):
   - **Messages Info Trafic - Requête globale**
   - **Prochains passages (plateforme Île-de-France Mobilités) - requête unitaire**
   - **Calculateur Île-de-France Mobilités - Accès générique (v2)**
4. Put the token in `.env`: `PRIM_API_KEY=...`

## Use it with Claude

- **Claude Code (local)**: `claude mcp add --transport http planb http://localhost:3000/mcp`
- **Claude on iPhone, web or Desktop**: deploy to Vercel first, then add `https://<your-project>.vercel.app/mcp` as a custom connector in Claude (Settings → Connectors). The mobile app needs a public HTTPS URL; it cannot reach `localhost`.

Deployment, protection and connector steps: [docs/deployment-vercel.md](docs/deployment-vercel.md) and [docs/mcp.md](docs/mcp.md).

## More documentation

- [PRIM API key and quotas](docs/prim-api-key.md)
- [Configuration](docs/configuration.md)
- [REST API](docs/rest-api.md)
- [MCP tools and iOS Shortcut](docs/mcp.md)
- [Deploy on Vercel](docs/deployment-vercel.md)
- [Development, tests and architecture](docs/development.md)
