# REST API

All inputs are query-string parameters. Responses are UTF-8 JSON. Response field names and human-readable messages are in French (stable API contract).

Places can be a stop name, an address, a place name, or the favorites `domicile`/`travail` when `HOME_PLACE`/`WORK_PLACE` are configured (see [configuration.md](configuration.md)).

Times are ISO 8601 in Paris local time with offset, e.g. `2026-01-15T11:03:00+01:00`.

## Endpoints

| Method | Path                        | MCP tool             | Parameters                                                                                                                                                                                                                                                                              |
| ------ | --------------------------- | -------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| GET    | `/health`                   | —                    | —                                                                                                                                                                                                                                                                                       |
| GET    | `/api/lieux`                | `rechercher_lieu`    | `q` (required, 2–100 chars), `type` (`tous`\|`arret`\|`ligne`\|`adresse`\|`lieu`, default `tous`), `limite` (1–20, default 5)                                                                                                                                                           |
| GET    | `/api/trafic`               | `etat_trafic`        | `ligne` (optional), `mode` (`metro`\|`rer`\|`transilien`\|`tram`\|`bus`\|`tous`, optional). Without filter: metro + RER                                                                                                                                                                 |
| GET    | `/api/lignes/:ligne/etat`   | `etat_ligne`         | `ligne` in the path, URL-encoded (e.g. `/api/lignes/RER%20A/etat`)                                                                                                                                                                                                                      |
| GET    | `/api/prochains-passages`   | `prochains_passages` | `station` (required), `ligne` (opt.), `direction` (opt., partial match), `limite` (1–30, default 6)                                                                                                                                                                                     |
| GET    | `/api/horaires`             | `horaires`           | `station` (required), `ligne` (opt.), `date` (opt.), `duree` in minutes (15–360, default 120), `limite` (1–50, default 10)                                                                                                                                                              |
| GET    | `/api/itineraire`           | `itineraire`         | `depart` (required), `arrivee` (required), `heure` (opt.), `arriverPar` (`true`/`false`, default `false`), `limite` (1–10, default 3), `accessible` (`true`/`false`), `correspondancesMax` (0–4), `eviterBus` (`true`/`false`), `velib` (`true`/`false` : ajoute une estimation Vélib') |
| GET    | `/api/brief-trajet`         | `brief_trajet`       | Same as `/api/itineraire` except `limite`; returns only the best journey plus its alerts                                                                                                                                                                                                |
| GET    | `/api/derniers-departs`     | `derniers_departs`   | `station` (required), `ligne` (opt.), `direction` (opt.), `date` (opt., default today 20:00 Paris or now if later; `YYYY-MM-DD` = 20:00 that day), `limite` (1–50, default 15)                                                                                                          |
| GET    | `/api/lignes/:ligne/arrets` | `arrets_ligne`       | `ligne` in the path, URL-encoded (e.g. `/api/lignes/RER%20A/arrets`)                                                                                                                                                                                                                    |
| GET    | `/api/proches`              | `departs_proches`    | `lat` (required, −90..90), `lon` (required, −180..180), `rayon` in metres (50–1500, default 400), `ligne` (opt.), `limite` (1–30, default 8)                                                                                                                                            |
| GET    | `/api/velib/proches`        | `velib_proches`      | `lat` (required), `lon` (required), `rayon` in metres (50–1500, default 400), `besoin` (`tous`\|`velos`\|`bornes`, default `tous`), `limite` (1–30, default 8)                                                                                                                          |

## Date/time input formats (`date`, `heure`)

Without an explicit offset, values are interpreted in Paris local time:

- `HH:mm` — next occurrence (rolls to tomorrow if already passed today);
- `YYYY-MM-DD` — midnight Paris time (for `horaires`: today means now; past dates are rejected);
- `YYYY-MM-DDTHH:mm` (or with seconds) — Paris local time, rolls to tomorrow if passed;
- full ISO 8601 with offset (`2026-01-15T10:00:00Z`, `+01:00`) — used as-is;
- `YYYYMMDDTHHMMSS` — Paris local time.

## Examples

```bash
curl "http://localhost:3000/api/lieux?q=Ch%C3%A2telet&type=arret&limite=5"
curl "http://localhost:3000/api/trafic"
curl "http://localhost:3000/api/trafic?mode=rer"
curl "http://localhost:3000/api/trafic?ligne=RER%20A"
curl "http://localhost:3000/api/lignes/RER%20B/etat"
curl "http://localhost:3000/api/prochains-passages?station=Ch%C3%A2telet&ligne=M1&direction=La%20D%C3%A9fense&limite=4"
curl "http://localhost:3000/api/horaires?station=Gare%20du%20Nord&ligne=RER%20B&duree=60&limite=5"
curl "http://localhost:3000/api/itineraire?depart=Ch%C3%A2telet&arrivee=La%20D%C3%A9fense&heure=08:30&limite=2"
curl "http://localhost:3000/api/itineraire?depart=Ch%C3%A2telet&arrivee=La%20D%C3%A9fense&heure=09:00&arriverPar=true"
curl "http://localhost:3000/api/itineraire?depart=Ch%C3%A2telet&arrivee=La%20D%C3%A9fense&accessible=true&correspondancesMax=1&eviterBus=true"

# Last departures of the evening for the metro 1
curl "http://localhost:3000/api/derniers-departs?station=Ch%C3%A2telet&ligne=M1"

# Stops served by the RER A
curl "http://localhost:3000/api/lignes/RER%20A/arrets"

# Next departures around a GPS position (Châtelet)
curl "http://localhost:3000/api/proches?lat=48.8584&lon=2.347&rayon=300&limite=6"

# One-call trip brief with favorites (HOME_PLACE / WORK_PLACE)
curl "http://localhost:3000/api/brief-trajet?depart=domicile&arrivee=travail"

# Vélib' stations around Châtelet where bikes can be taken
curl "http://localhost:3000/api/velib/proches?lat=48.8584&lon=2.347&rayon=300&besoin=velos"

# Itinerary with a Vélib' option (walk + bike + walk estimate)
curl "http://localhost:3000/api/itineraire?depart=Ch%C3%A2telet&arrivee=Op%C3%A9ra&velib=true"
```

## Response shapes (excerpts)

```jsonc
// GET /api/trafic
{
  "filtres": { "mode": ["metro", "rer"] },
  "resume": { "bloquee": 1, "perturbee": 1, "information": 1 },
  "perturbations": [
    {
      "id": "d1",
      "titre": "Trafic perturbé sur la ligne 1",
      "message": "Incident à Châtelet, temps d’attente allongés.",
      "gravite": "perturbee", // bloquee | perturbee | information
      "graviteSource": "PERTURBEE", // raw PRIM severity
      "lignes": [{ "id": "line:IDFM:C01371", "nom": "RATP Métro 1", "code": "1", "mode": "metro" }],
      "periodes": [{ "debut": "2026-01-15T05:00:00+01:00", "fin": "2026-01-15T12:00:00+01:00" }],
      "derniereMaj": "2026-01-15T09:00:00+01:00",
    },
  ],
}
```

```jsonc
// GET /api/prochains-passages?station=Châtelet&ligne=M1
{
  "arret": { "id": "stop_area:IDFM:71264", "nom": "Châtelet (Paris)" },
  "ligne": { "id": "line:IDFM:C01371", "nom": "RATP Métro 1", "code": "1", "mode": "metro" },
  "passages": [
    {
      "ligne": { "id": "line:IDFM:C01371", "code": "C01371", "nom": "M1" },
      "direction": "La Défense",
      "destination": "La Défense (Grande Arche)",
      "heureTheorique": null, // null when SIRI sends no aimed time
      "heurePrevue": "2026-01-15T11:09:18+01:00",
      "retardMinutes": null,
      "statut": "a_l_heure", // a_l_heure | retarde | en_avance | supprime | inconnu
      "statutSource": "onTime",
      "quai": null,
      "dansMinutes": 3,
    },
  ],
}
// Empty list: "passages": [] plus a "message" explaining why (partial real-time coverage, wrong line/direction, etc.).
```

```jsonc
// GET /api/horaires?station=Châtelet&ligne=M1
{
  "arret": { "id": "stop_area:IDFM:71264", "nom": "Châtelet (Paris)" },
  "ligne": { "id": "line:IDFM:C01371", "nom": "RATP Métro 1", "code": "1", "mode": "metro" },
  "debut": "2026-01-15T11:00:00+01:00",
  "dureeMinutes": 120,
  "horaires": [
    {
      "ligne": { "id": "line:IDFM:C01371", "code": "1", "nom": "1", "mode": "metro" },
      "direction": "La Défense (Puteaux)",
      "heure": "2026-01-15T11:02:00+01:00",
      "heureTheorique": "2026-01-15T11:02:00+01:00",
      "tempsReel": false,
    },
  ],
}
```

```jsonc
// GET /api/itineraire?depart=Châtelet&arrivee=La Défense
{
  "depart": {
    "requete": "Châtelet",
    "nom": "Châtelet (Paris)",
    "coordonnees": { "lat": 48.858354, "lon": 2.348491 },
  },
  "arrivee": {
    "requete": "La Défense",
    "nom": "La Défense (Puteaux)",
    "coordonnees": { "lat": 48.8918, "lon": 2.2379 },
  },
  "heure": "2026-01-15T11:00:00+01:00",
  "typeHeure": "depart", // depart | arrivee
  "itineraires": [
    {
      "dureeMinutes": 20,
      "depart": "2026-01-15T11:05:00+01:00",
      "arrivee": "2026-01-15T11:25:00+01:00",
      "correspondances": 0,
      "statut": "steady",
      "alertes": [
        {
          "ligne": { "id": "line:IDFM:C01742", "nom": "A", "code": "A" },
          "perturbations": [{ "id": "…", "titre": "RER A : …", "gravite": "perturbee" }],
        },
      ],
      "sections": [
        {
          "type": "rue",
          "mode": "walking",
          "dureeMinutes": 3,
          "de": "Rue de Rivoli",
          "vers": "Châtelet",
        },
        {
          "type": "transport_public",
          "mode": "rer",
          "dureeMinutes": 15,
          "de": "Châtelet - Les Halles",
          "vers": "La Défense",
          "ligne": {
            "code": "A",
            "nom": "A",
            "direction": "Saint-Germain-en-Laye",
            "reseau": "RATP",
          },
        },
      ],
    },
  ],
}
```

Journey section types: `transport_public`, `rue` (street network / walking, with its raw Navitia `mode`), `attente`, `correspondance`, or the raw Navitia type for rare cases.

Each journey carries `alertes`: active or planned disruptions on the lines it uses (grouped by line: `ligne` + `perturbations` with `id`, `titre`, `gravite`). If the traffic API is momentarily unavailable, the journey is still returned with `alertes: []` and `alertesIndisponibles: true` at the top level.

```jsonc
// GET /api/derniers-departs?station=Châtelet&ligne=M1
{
  "arret": { "id": "stop_area:IDFM:71264", "nom": "Châtelet (Paris)" },
  "ligne": { "id": "line:IDFM:C01371", "nom": "RATP Métro 1", "code": "1", "mode": "metro" },
  "debut": "2026-01-15T22:30:00+01:00",
  "fin": "2026-01-16T05:00:00+01:00",
  "derniersDeparts": [
    {
      "ligne": { "id": "line:IDFM:C01371", "code": "1", "nom": "1", "mode": "metro" },
      "direction": "Château de Vincennes (Vincennes)",
      "heure": "2026-01-16T00:58:00+01:00",
      "heureTheorique": "2026-01-16T00:58:00+01:00",
      "tempsReel": false,
    },
  ],
}
// Sorted latest first, one entry per line and direction. The search window lasts up to 8 hours,
// capped at the next 05:00 Paris time so the first trains of the next morning are not included.
```

```jsonc
// GET /api/proches?lat=48.8584&lon=2.347&rayon=300
{
  "point": { "lat": 48.8584, "lon": 2.347 },
  "rayonMetres": 300,
  "arrets": [
    { "id": "stop_area:IDFM:463834", "nom": "Châtelet", "distanceMetres": 33 },
    { "id": "stop_area:IDFM:42587", "nom": "Châtelet", "distanceMetres": 68 },
  ],
  "passages": [
    {
      "ligne": { "id": "line:IDFM:C01742", "code": "C01742", "nom": "A" },
      "direction": "Saint-Germain-en-Laye",
      "destination": "Saint-Germain-en-Laye",
      "heureTheorique": null,
      "heurePrevue": "2026-01-15T22:40:00+01:00",
      "retardMinutes": null,
      "statut": "a_l_heure",
      "statutSource": "onTime",
      "quai": null,
      "dansMinutes": 3,
      "arret": { "id": "stop_area:IDFM:463834", "nom": "Châtelet", "distanceMetres": 33 },
    },
  ],
}
// Up to 3 nearest stop areas are queried in real time; passages are merged and sorted by time.
```

```jsonc
// GET /api/lignes/RER A/arrets
{
  "ligne": { "id": "line:IDFM:C01742", "nom": "RER A", "code": "A", "mode": "rer" },
  "arrets": [
    { "id": "stop_area:IDFM:…", "nom": "Auber", "coordonnees": { "lat": 48.872, "lon": 2.328 } },
  ],
}
```

```jsonc
// GET /api/velib/proches?lat=48.8584&lon=2.347&rayon=300&besoin=velos
{
  "point": { "lat": 48.8584, "lon": 2.347 },
  "rayonMetres": 300,
  "besoin": "velos",
  "stations": [
    {
      "id": "1021",
      "nom": "Victoria - Place du Chatelet",
      "coordonnees": { "lat": 48.8589, "lon": 2.3467 },
      "distanceMetres": 46,
      "velosDisponibles": 18,
      "velosMecaniques": 7,
      "velosElectriques": 11,
      "bornesDisponibles": 4,
      "capacite": 22,
      "locationPossible": true,
      "retourPossible": true,
      "derniereMaj": "2026-01-15T10:59:00+01:00",
    },
  ],
}
```

```jsonc
// GET /api/itineraire?...&velib=true — added top-level "velib" field
{
  // … depart, arrivee, heure, typeHeure, itineraires (unchanged) …
  "velib": {
    "disponible": true,
    "dureeEstimeeMinutes": 13,
    "marcheMinutes": 5,
    "veloMinutes": 8,
    "distanceVeloMetres": 1980,
    "stationDepart": {
      "id": "1021",
      "nom": "Halles - Bourdonnais",
      "coordonnees": { "lat": 48.8604, "lon": 2.346 },
      "distanceMetres": 234,
      "marcheMinutes": 3,
      "velosDisponibles": 18,
      "velosMecaniques": 15,
      "velosElectriques": 3,
    },
    "stationArrivee": {
      "id": "…",
      "nom": "…",
      "coordonnees": { "lat": 48.871, "lon": 2.337 },
      "distanceMetres": 120,
      "marcheMinutes": 2,
      "bornesDisponibles": 8,
    },
    "message": "Estimation indicative (distance à vol d’oiseau majorée de 25 %, marche 4,8 km/h, vélo 15 km/h) ; vérifiez les stations sur place.",
  },
}
// If no suitable station is found: { "disponible": false, "message": "…" } — the transit itineraries are still returned.
```

## Errors

```json
{
  "error": {
    "code": "VALIDATION_ERROR",
    "message": "Paramètres invalides.",
    "details": { "issues": [{ "champ": "q", "message": "…" }] }
  }
}
```

| Code                    | HTTP          | Meaning                                                                                                                      |
| ----------------------- | ------------- | ---------------------------------------------------------------------------------------------------------------------------- |
| `VALIDATION_ERROR`      | 400           | Invalid input (`details.issues[]`) or date out of bounds (`date_out_of_bounds`)                                              |
| `NOT_FOUND`             | 404           | Unknown stop, line or place; unknown route; unknown stop in journey planner                                                  |
| `NO_JOURNEY`            | 404           | No journey found (`no_solution`, no service that day, empty list)                                                            |
| `UPSTREAM_RATE_LIMITED` | 503           | PRIM quota exceeded (429)                                                                                                    |
| `UPSTREAM_TIMEOUT`      | 504           | PRIM did not answer within `PRIM_TIMEOUT_MS`                                                                                 |
| `UPSTREAM_UNAVAILABLE`  | 502           | PRIM unreachable or 5xx                                                                                                      |
| `UPSTREAM_REJECTED`     | 502           | PRIM refused the call: 401/403 (bad key or missing API subscription), 400/404 (Navitia error, see `details.upstreamErrorId`) |
| `UPSTREAM_BAD_RESPONSE` | 502           | Non-JSON or schema-invalid PRIM response (`details.issues` or `details.path`)                                                |
| `INTERNAL_ERROR`        | 500           | Unexpected internal error (generic message, no leak)                                                                         |
| `CONFIG_ERROR`          | 500 / startup | Invalid configuration                                                                                                        |

## Known limits

- **Vélib' option**: `velib=true` searches Vélib' stations within 800 m of the departure (with bikes and renting enabled) and 800 m of the arrival (with free docks and returning enabled), picks the pair minimising walk + bike + walk time, and returns an **estimate** (straight-line distance × 1.25, walking 4.8 km/h, cycling 15 km/h). It is an indicative alternative to the transit itineraries, not a road-accurate route. If the Vélib' dataset is unavailable or no suitable station exists, `velib` is `{ disponible: false, message }` and the transit itineraries are still returned. `velib_proches` uses the same Paris open-data dataset (`velib-disponibilite-en-temps-reel`) with a chosen radius and `besoin=velos|bornes` filter.

- **Last departures window**: `derniers_departs` searches up to 8 hours from the start time, capped at the next 05:00 Paris time. On a timetable with no later service that day, it returns an empty list with a message.
- **Nearby departures data source**: `departs_proches` uses the free IDFM open-data stop reference (`data.iledefrance-mobilites.fr`, dataset `arrets`) to find the 3 nearest stop areas, then the real-time API. If that open-data endpoint is unavailable, the endpoint returns `UPSTREAM_UNAVAILABLE` (502). If one stop's real-time feed fails, the others are still returned.
- **Itinerary options**: `accessible` maps to Navitia's `wheelchair=true`; `correspondancesMax` maps to `max_nb_transfers`; `eviterBus` fetches extra candidates and removes journeys containing a bus section locally.
- **Favorites**: `domicile`/`maison`/`home` and `travail`/`bureau`/`boulot`/`work`/`office` are replaced by `HOME_PLACE`/`WORK_PLACE`. If the favorite is not configured, the tool returns `VALIDATION_ERROR` with a message naming the missing variable.

- **Partial real-time coverage**: SIRI does not return departures for every stop or line (notably some SNCF trains). An empty `prochains_passages` result is not an error; a `message` explains it and `horaires` is the fallback.
- **Past real-time departures**: SIRI sometimes keeps departures that already left; PlanB drops anything more than 2 minutes in the past. Some feeds omit aimed times, so `heureTheorique` and `retardMinutes` may be `null`, and `statut` comes from SIRI's `DepartureStatus`.
- **Theoretical timetables only**: `horaires` uses `base_schedule`. Real-time data comes only from `prochains_passages`.
- **Planned disruptions included**: `etat_trafic` and `etat_ligne` include future works; use `periodes` (`debut`/`fin`) to tell what is active. `etat_trafic` defaults to metro + RER; `mode=tous` includes network-wide disruptions.
- **PRIM mode labels**: PRIM/Navitia use `RapidTransit` for RER and `LocalTrain` for Transilien; PlanB normalises them to `rer` and `transilien`.
- **Line resolution heuristic**: `M1`, `1`, `Métro 1`, `RER A`, `A`, `T3a`, `3a`, `Transilien N` are recognised; metro wins ties (`1` → Métro 1). An explicit mode prefix with no match (`M99`, `RER Z`) returns `NOT_FOUND`. Raw IDs `line:IDFM:…` and `stop_area:IDFM:…` are accepted.
- **Stop schedules pagination**: Navitia returns 10 `stop_schedules` per page by default and can hide the requested line; PlanB requests `count=1000` and follows pagination up to 6 pages. PRIM SIRI responses often use arrays of `{ value }` objects, which PlanB unwraps.
- **Cache is per process/instance**: in-memory only, cleared on restart, not shared between Vercel instances.
- **No built-in authentication**: neither `/api/*` nor `/mcp`. A public deployment lets anyone query the read-only endpoints and consume your PRIM quota.
- **Journey sections**: `street_network` sections are exposed as `type: "rue"` with the raw Navitia `mode` (`walking`, etc.); rare Navitia types are passed through unchanged.
