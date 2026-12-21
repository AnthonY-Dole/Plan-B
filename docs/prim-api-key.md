# PRIM account and API key

PlanB only needs **one account** and **one API token**, but that token must be subscribed to three APIs on the PRIM platform.

| Item           | Detail                                                             |
| -------------- | ------------------------------------------------------------------ |
| Service        | PRIM — Point d'information multimodal, Île-de-France Mobilités     |
| Website        | <https://prim.iledefrance-mobilites.fr>                            |
| Cost           | Free                                                               |
| Authentication | `apikey: <token>` request header (sent by PlanB, never by clients) |
| Default quota  | 5 requests/second and 1,000 requests/day **per API**               |

## Steps

1. Create a free account at <https://prim.iledefrance-mobilites.fr>.
2. Open your account menu → **Mes jetons d'authentification** → **API** tab → **Générer mon jeton**. Copy the token immediately: it is shown in full only once (generating a new one invalidates the previous one).
3. Subscribe to the three APIs. One token works for the whole account; there is nothing to paste on the API page.
   - **Messages Info Trafic - Requête globale** (`idfm-disruptions_bulk`) — <https://prim.iledefrance-mobilites.fr/fr/apis/idfm-disruptions_bulk>
   - **Prochains passages (plateforme Île-de-France Mobilités) - requête unitaire**
   - **Calculateur Île-de-France Mobilités - Accès générique (v2)**

   Open each API page — or <https://prim.iledefrance-mobilites.fr/fr/etat-des-api>, which lists **S'abonner à l'API** buttons — and click **S'abonner à l'API** / **S'abonner**.

4. Put the token in `.env` as `PRIM_API_KEY` (locally) or in Vercel environment variables (deployed).
5. Quota usage and free quota increases are managed on the **Ma consommation API** page.

## Which API is used by which tool

| PRIM API                                                   | Endpoint used                     | MCP tools                                   |
| ---------------------------------------------------------- | --------------------------------- | ------------------------------------------- |
| Messages Info Trafic - Requête globale                     | `disruptions_bulk/disruptions/v2` | `etat_trafic`, `etat_ligne`                 |
| Prochains passages - requête unitaire                      | `stop-monitoring` (SIRI)          | `prochains_passages`                        |
| Calculateur Île-de-France Mobilités - Accès générique (v2) | `v2/navitia/*`                    | `rechercher_lieu`, `horaires`, `itineraire` |

## Quick check

From a terminal (do not share the token):

```bash
curl -s -H "apikey: $PRIM_API_KEY" \
  "https://prim.iledefrance-mobilites.fr/marketplace/disruptions_bulk/disruptions/v2" | head -c 200
```

- `401`: wrong or incomplete token, or the token is not subscribed to that API. PlanB returns `UPSTREAM_REJECTED` (502) with a message mentioning `PRIM_API_KEY`.
- `429`: quota exceeded. PlanB returns `UPSTREAM_RATE_LIMITED` (503).

## Quota protection

- Responses are cached in memory for 30 seconds by default (`CACHE_TTL_MS`).
- Concurrent identical PRIM requests are coalesced into a single upstream call.
- `CACHE_TTL_MS=0` disables both caching and coalescing.
