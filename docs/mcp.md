# MCP server: Claude, Claude Code and iPhone

PlanB exposes an MCP server over **Streamable HTTP** at `/mcp`.

- **Stateless**: no session ID, direct JSON responses, one MCP server and transport per request. Restarts and serverless instances never lose a session.
- **POST only**: `GET`/`DELETE /mcp` return `405` with `Allow: POST`; there is no SSE stream.
- **Headers for POST**: `Content-Type: application/json` and `Accept: application/json, text/event-stream` (MCP clients send these automatically).
- **Results**: successful tool calls return pretty-printed JSON text; errors return `isError: true` with `{"erreur":{"code","message","details"}}` and never crash the server.

## Claude Code

```bash
claude mcp add --transport http planb http://localhost:3000/mcp
# or, once deployed:
claude mcp add --transport http planb https://<your-project>.vercel.app/mcp
claude mcp list
```

## Claude on iPhone, web or Desktop

The Claude mobile app cannot reach `localhost` or a private WSL/LAN address: remote MCP connectors are **cloud-side**, so PlanB must be reachable on a **public HTTPS URL**. Deploy it to Vercel first (see [deployment-vercel.md](deployment-vercel.md)):

1. Check that `https://<your-project>.vercel.app/health` returns `{"statut":"ok",…}`.
2. In Claude: **Settings → Connectors → Add custom connector**.
3. Name it `PlanB` and paste `https://<your-project>.vercel.app/mcp`.
4. Start a chat and ask, for example: “Quels sont les prochains passages du RER A à Châtelet ?” The six PlanB tools are called from Anthropic's servers.

The same URL works for Claude web and the Desktop app as a remote connector. If your Claude plan does not offer custom connectors, use Claude Code with the same URL.

> A public deployment has no authentication: anyone with the URL can call the tools and consume your PRIM quota (read-only, no writes, no key leak). Delete the deployment or put access control in front of it after testing.

### Local Claude Desktop bridge

If you prefer a local stdio server entry in `claude_desktop_config.json`:

```json
{
  "mcpServers": {
    "planb": {
      "command": "npx",
      "args": ["-y", "mcp-remote", "http://localhost:3000/mcp"]
    }
  }
}
```

`mcp-remote` is a third-party stdio↔HTTP bridge (not installed by PlanB).

## Manual check with curl

```bash
curl -s http://localhost:3000/mcp \
  -H 'Content-Type: application/json' \
  -H 'Accept: application/json, text/event-stream' \
  -d '{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2025-03-26","capabilities":{},"clientInfo":{"name":"curl","version":"1"}}}'

curl -s http://localhost:3000/mcp \
  -H 'Content-Type: application/json' \
  -H 'Accept: application/json, text/event-stream' \
  -d '{"jsonrpc":"2.0","id":2,"method":"tools/list","params":{}}'

curl -s http://localhost:3000/mcp \
  -H 'Content-Type: application/json' \
  -H 'Accept: application/json, text/event-stream' \
  -d '{"jsonrpc":"2.0","id":3,"method":"tools/call","params":{"name":"prochains_passages","arguments":{"station":"Châtelet","ligne":"M1","limite":3}}}'
```

## Tools reference

All tools validate their arguments with zod (visible in `tools/list`) and return the same JSON structures as the REST API described in [rest-api.md](rest-api.md). Where a place is expected, `domicile` / `travail` (and `home` / `work`) resolve to `HOME_PLACE` / `WORK_PLACE` when configured.

### `rechercher_lieu`

Find stops/stations, addresses, places (POIs) or lines from free text. Useful to check station spelling or find a line code before calling other tools.

| Argument | Type                                                | Default  | Description |
| -------- | --------------------------------------------------- | -------- | ----------- |
| `q`      | string (2–100)                                      | required | Search text |
| `type`   | `tous` \| `arret` \| `ligne` \| `adresse` \| `lieu` | `tous`   | Result type |
| `limite` | integer 1–20                                        | `5`      | Max results |

```json
{ "q": "Châtelet", "type": "arret", "limite": 3 }
```

Returns `requete`, `type`, `resultats[]` (`id`, `nom`, `type`, `libelle`, `coordonnees`; or `code`/`mode` for a line), and `message` when empty.

### `etat_trafic`

Current and planned disruptions. Without filter: **metro + RER**. `mode: "tous"` includes all modes and network-wide disruptions not attached to a line.

| Argument | Type                                                          | Default | Description                                                                                            |
| -------- | ------------------------------------------------------------- | ------- | ------------------------------------------------------------------------------------------------------ |
| `ligne`  | string                                                        | —       | Target a line (`M1`, `RER A`, `T3a`, `Transilien N`, `line:IDFM:C01743`). Takes precedence over `mode` |
| `mode`   | `metro` \| `rer` \| `transilien` \| `tram` \| `bus` \| `tous` | —       | Target a mode; `tous` = everything                                                                     |

```json
{ "mode": "rer" }
```

Returns `filtres`, `resume` (`bloquee`, `perturbee`, `information`) and `perturbations[]`.

### `etat_ligne`

Consolidated status of one line: `normale`, `information`, `perturbee` or `bloquee` (highest severity wins).

| Argument | Type   | Default  | Description                                         |
| -------- | ------ | -------- | --------------------------------------------------- |
| `ligne`  | string | required | `M1`, `RER B`, `T3a`, `Transilien N`, `line:IDFM:…` |

```json
{ "ligne": "RER B" }
```

Returns `ligne`, `etat`, `resume`, `perturbations[]`.

### `prochains_passages`

Real-time next departures (SIRI stop-monitoring, stop-area level). Departures more than 2 minutes in the past are dropped.

| Argument    | Type         | Default  | Description                                                                                 |
| ----------- | ------------ | -------- | ------------------------------------------------------------------------------------------- |
| `station`   | string       | required | Stop or station name (`Châtelet`, `Gare du Nord`, `La Défense`)                             |
| `ligne`     | string       | —        | Line filter (`M1`, `RER A`…); sent as SIRI `LineRef` and checked again locally              |
| `direction` | string       | —        | Partial match on direction/destination (`Nation`, `Saint-Germain`), accent/case-insensitive |
| `limite`    | integer 1–30 | `6`      | Max departures after sorting                                                                |

```json
{ "station": "Châtelet", "ligne": "M1", "direction": "La Défense", "limite": 4 }
```

Returns `arret`, `ligne` (if filtered), `direction` (if filtered), `passages[]` sorted by expected time, and `message` when empty. **An empty list is normal** (partial real-time coverage) → offer `horaires`.

### `horaires`

Theoretical timetables (`base_schedule`) for upcoming departures at a stop, all lines or one line. Fetches all Navitia schedule pages (`count=1000` + pagination).

| Argument  | Type                     | Default  | Description                                                                   |
| --------- | ------------------------ | -------- | ----------------------------------------------------------------------------- |
| `station` | string                   | required | Stop or station name                                                          |
| `ligne`   | string                   | —        | Line filter                                                                   |
| `date`    | string                   | now      | `HH:mm`, `YYYY-MM-DD`, `YYYY-MM-DDTHH:mm`, ISO with offset, `YYYYMMDDTHHMMSS` |
| `duree`   | integer 15–360 (minutes) | `120`    | Window duration                                                               |
| `limite`  | integer 1–50             | `10`     | Max departures (global sort)                                                  |

```json
{ "station": "Gare du Nord", "ligne": "RER B", "duree": 60, "limite": 5 }
```

Returns `arret`, `ligne` (if filtered), `debut`, `dureeMinutes`, `horaires[]`, and `message` when empty.

### `itineraire`

Public transport (+ walking) journey planning between two places.

| Argument             | Type         | Default  | Description                                                                                                |
| -------------------- | ------------ | -------- | ---------------------------------------------------------------------------------------------------------- |
| `depart`             | string       | required | Stop name, address, place or favorite (`domicile`, `travail`)                                              |
| `arrivee`            | string       | required | Stop name, address, place or favorite                                                                      |
| `heure`              | string       | now      | Departure time, or arrival time if `arriverPar=true`                                                       |
| `arriverPar`         | boolean      | `false`  | If `true`, `heure` is required and means the desired arrival time                                          |
| `limite`             | integer 1–10 | `3`      | Max journeys                                                                                               |
| `accessible`         | boolean      | `false`  | Prefer step-free / wheelchair-accessible journeys (`wheelchair=true` on Navitia)                           |
| `correspondancesMax` | integer 0–4  | —        | Maximum number of transfers                                                                                |
| `eviterBus`          | boolean      | `false`  | Remove journeys that include a bus leg                                                                     |
| `velib`              | boolean      | `false`  | Add a top-level `velib` estimate (walk + bike + walk) with departure/arrival stations and live bikes/docks |

```json
{ "depart": "Châtelet", "arrivee": "Opéra", "heure": "08:30", "accessible": true, "velib": true }
```

Returns `depart`, `arrivee` (resolved names + coordinates), `heure`, `typeHeure` (`depart` | `arrivee`) and `itineraires[]`. Each journey has `alertes`: disruptions on the lines it uses (`ligne` + `perturbations` with `id`, `titre`, `gravite`). If the traffic feed is unavailable, journeys are still returned with `alertes: []` and `alertesIndisponibles: true`. When no journey exists, the tool returns an error with code `NO_JOURNEY`.

With `velib=true`, the response also contains a top-level `velib` object: `disponible`, and when available `dureeEstimeeMinutes`, `marcheMinutes`, `veloMinutes`, `distanceVeloMetres`, `stationDepart` (nearest station with bikes within 800 m, plus live counts) and `stationArrivee` (free docks within 800 m). It is a quick estimate (straight-line distance × 1.25, walk 4.8 km/h, bike 15 km/h) to compare with transit for short trips. If no station is usable or the dataset is down, `velib` is `{ disponible: false, message }` and the transit itineraries are still returned.

### `brief_trajet`

One-call summary: best journey + disruption alerts on the lines it uses. Same arguments as `itineraire` except `limite`; works with favorites `domicile`/`travail` when `HOME_PLACE`/`WORK_PLACE` are set, and with `velib=true`.

```json
{ "depart": "domicile", "arrivee": "travail", "velib": true }
```

Returns `depart`, `arrivee`, `heure`, `typeHeure`, `itineraire` (single journey with `alertes` and `sections`), `alertes`, and `velib` when `velib=true`.

### `derniers_departs`

Last planned departure of the evening for each line and direction at a stop: “last RER A to La Défense”, “last metro”.

| Argument    | Type         | Default                            | Description                                                  |
| ----------- | ------------ | ---------------------------------- | ------------------------------------------------------------ |
| `station`   | string       | required                           | Stop or station name                                         |
| `ligne`     | string       | —                                  | Optional line filter (`M1`, `RER A`, `Bus 38`)               |
| `direction` | string       | —                                  | Partial match on direction/destination                       |
| `date`      | string       | today 20:00 Paris, or now if later | Start of the search; `YYYY-MM-DD` means 20:00 Paris that day |
| `limite`    | integer 1–50 | `15`                               | Max last departures                                          |

```json
{ "station": "Châtelet", "ligne": "M1" }
```

Searches up to 8 hours from the start, capped at the next 05:00 Paris time (so the first trains of the next morning are excluded). Returns `arret`, `ligne` (if filtered), `debut`, `fin`, `derniersDeparts` sorted latest first (`ligne`, `direction`, `heure`, `heureTheorique`, `tempsReel`), and `message` when nothing is found.

### `arrets_ligne`

All stops served by a line, with IDs and coordinates.

| Argument | Type   | Default  | Description                                   |
| -------- | ------ | -------- | --------------------------------------------- |
| `ligne`  | string | required | `M1`, `RER A`, `Bus 38`, `T3a`, `line:IDFM:…` |

```json
{ "ligne": "RER A" }
```

Returns `ligne` and `arrets[]` sorted by name (`id`, `nom`, `coordonnees`).

### `departs_proches`

Next real-time departures around a GPS position, across all modes.

| Argument | Type                     | Default  | Description          |
| -------- | ------------------------ | -------- | -------------------- |
| `lat`    | number                   | required | WGS84 latitude       |
| `lon`    | number                   | required | WGS84 longitude      |
| `rayon`  | integer 50–1500 (metres) | `400`    | Search radius        |
| `ligne`  | string                   | —        | Optional line filter |
| `limite` | integer 1–30             | `8`      | Max departures       |

```json
{ "lat": 48.8584, "lon": 2.347, "rayon": 300, "limite": 6 }
```

Finds the 3 nearest stop areas from the IDFM open-data stop reference (no PRIM quota), queries each in real time, then returns `point`, `rayonMetres`, `arrets` (`id`, `nom`, `distanceMetres`) and `passages` merged and sorted by time, each tagged with its `arret` and distance.

### `velib_proches`

Nearby Vélib' Métropole stations with live availability (Paris open data, no PRIM quota).

| Argument | Type                          | Default  | Description                                                                                |
| -------- | ----------------------------- | -------- | ------------------------------------------------------------------------------------------ |
| `lat`    | number                        | required | WGS84 latitude                                                                             |
| `lon`    | number                        | required | WGS84 longitude                                                                            |
| `rayon`  | integer 50–1500 (metres)      | `400`    | Search radius                                                                              |
| `besoin` | `tous` \| `velos` \| `bornes` | `tous`   | All stations, stations where a bike can be taken, or stations where a bike can be returned |
| `limite` | integer 1–30                  | `8`      | Max stations                                                                               |

```json
{ "lat": 48.8584, "lon": 2.347, "rayon": 300, "besoin": "velos" }
```

Returns `point`, `rayonMetres`, `besoin` and `stations` sorted by distance (`id`, `nom`, `coordonnees`, `distanceMetres`, `velosDisponibles`, `velosMecaniques`, `velosElectriques`, `bornesDisponibles`, `capacite`, `locationPossible`, `retourPossible`, `derniereMaj`).

## iOS Shortcut via REST

1. In the **Shortcuts** app, add **Get Contents of URL**.
2. URL: `https://<your-project>.vercel.app/api/prochains-passages?station=Châtelet&ligne=M1&limite=4`, method `GET`.
   For dynamic input: **Ask for Input** (text) → **Add to URL** / **URL Encode**.
3. Add **Get Dictionary Value**: `passages` → `0` → `heurePrevue`, or **Quick Look** to show the raw JSON.
4. Optional: pair with **Show Notification** and an automation trigger.
5. Journey example: `…/api/itineraire?depart=Châtelet&arrivee=La%20Défense` → `itineraires` → `0` → `dureeMinutes`.
