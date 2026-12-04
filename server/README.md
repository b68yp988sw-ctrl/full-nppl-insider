# NPPL INSIDER server (Cloudflare Worker) — Met Office warnings + Grok warning summaries

**Status: written and tested offline, NOT deployed.** Nothing here is live.

The app is a static GitHub Pages site, so it cannot keep secret keys. This small Worker does two jobs:

| Path | What it does |
| --- | --- |
| `GET /warnings` | Fetches **Met Office Weather Warnings** from the Met Office National Severe Weather Warning Service (NSWWS) API v1.1 on Met Office Weather DataHub and passes them to the app unchanged (GeoJSON, warning shapes as MultiPolygons). Keeps the DataHub key secret. Cached 60 seconds. |
| `POST /summary/warning` | Grok (xAI API) writes a 1–2 sentence plain-English summary of **one live Met Office warning**. The app sends only the warning ID; the Worker looks the warning up in its own copy of the Met Office data, so nobody can use it as a free chatbot. One summary per warning version, cached and shared by everyone until the warning ends. |
| `GET /health` | Shows whether the two keys are set (never their values). |

**The go / caution / no-go flying check does not use this server or Grok.** The app works out the rating and writes the summary itself, from fixed rules (`js/fly-check.js`), so it is free and works with only the forecast download. (Christopher's choice, 27 Nov 2026.)

## Why a server is needed for warnings (checked 27 Nov 2026, 10:57 UK time)
- Met Office public RSS feed `https://www.metoffice.gov.uk/public/data/PWSCache/WarningsRSS/Region/UK` (and `/Region/se` etc.): works without a key, but sends **no `Access-Control-Allow-Origin` header**, so a browser app cannot read it, and it gives text only, **no warning shapes**.
- NSWWS API v1.1 `https://data.hub.api.metoffice.gov.uk/nswws/v1.1/objects/feed`: does send `Access-Control-Allow-Origin: *`, gives the shapes, levels, types and valid times, **but needs a DataHub API key** (`apikey` header). Putting the key in the app would expose it, so the Worker holds it.
- NSWWS is **free**: 20,000 requests per day, 200 per second (Weather DataHub pricing page). This Worker uses at most about 2,900 a day (feed + snapshot once a minute when busy).

## Licence rules the app follows (NSWWS Open Licence, Version 1)
- Shown as "Met Office Weather Warnings" with "© Crown copyright [year], Met Office", the issue time, and a link to https://weather.metoffice.gov.uk/warnings-and-advice/uk-warnings.
- The disclaimer "Time delays between this app and the metoffice.gov.uk website are possible…" is on the Warnings tab.
- The official headline and text are shown word for word; the Grok summary is extra, shown beside them and labelled.
- Delay must average under 5 minutes and never exceed 10: the Worker caches 60 seconds; the app refreshes every 5 minutes while the page is open.

## What Christopher needs to do to switch it on
1. **Met Office key (free):** sign up at https://datahub.metoffice.gov.uk, subscribe to the free **Warnings (NSWWS)** plan, copy the API key.
2. **Grok key:** sign in at https://console.x.ai, add a little credit, create an API key.
3. **Cloudflare (free):** create an account at https://dash.cloudflare.com/sign-up.
4. On a computer with Node.js, in this `server` folder:
   ```
   npx wrangler login
   npx wrangler secret put METOFFICE_API_KEY
   npx wrangler secret put XAI_API_KEY
   npx wrangler deploy
   ```
   Optional daily cap on Grok calls: `npx wrangler kv namespace create USAGE`, paste the id into `wrangler.toml` and remove the `#` from that block.
5. Open the printed `https://nppl-insider-ai.<name>.workers.dev/health` — it should say both keys are set.
6. In the app: **Settings → Live Met Office warnings and Grok summaries → Server address**, paste the address, Save. (Or put it in `DEFAULT_SERVER` in `js/fly-check.js` so everyone gets it.)

## Grok model and cost (from docs.x.ai, 27 Nov 2026)
- Endpoint: `POST https://api.x.ai/v1/responses` (Responses API), `Authorization: Bearer <key>`.
- Model: `grok-4.20-0309-non-reasoning` (alias `grok-4.20-non-reasoning`), set in `wrangler.toml` as `XAI_MODEL`. It is the cheapest text model listed: **$1.25 per million input tokens, $2.50 per million output tokens**. Non-reasoning, so no hidden thinking tokens are billed.
- One warning summary ≈ 700 input + up to 220 output tokens ≈ **$0.0011–0.0014 ≈ £0.0009–0.0011 (about a tenth of a penny)**, at $1 = £0.763 (26 Nov 2026 rate).
- Each warning version is summarised **once and shared by every user**, so the cost follows the number of warnings, not users: even 50 warnings a month is about 5p.
- Limits in the code: 220 output tokens maximum, 10 Grok calls a minute per phone, optional 100 a day hard cap, request body 4 KB maximum, only the app's web address may call it.

## Not verified (needs a real key)
- The exact NSWWS v1.1 Atom feed layout with a real key. The code follows the Met Office v1.0 docs and an open-source integration that reported (Aug 2026) v1.1 uses the `apikey` header and a `rel="related"` link to the GeoJSON snapshot. Check `/warnings` once after deploying.
- Whether xAI needs prepaid credit before the first call (likely; check console.x.ai billing).

## Tests
`node test-worker.mjs` — offline, fake Met Office and xAI replies, no keys, no network.

## Runway layouts (data/uk-runways.js)

`python3 server/build-uk-runways.py <AIP AD 2 text dir> <openAIP gb_apt.geojson> <OpenStreetMap runways json> data/uk-runways.js`

- UK AIP aerodromes: runway ends, true bearings, length x width, surface and threshold elevations straight from
  AD 2.12 / 2.13 (`server/uk_aip_runways.py`). The runway is drawn from the AIP threshold positions, extended behind
  any displaced threshold given in the AD 2.12 remarks (or, with no remark, by TORA minus LDA from AD 2.13 when that
  adds up to the AIP length). Runways with no threshold position in the AIP are not drawn.
- Other aerodromes: the OpenStreetMap runway line (Overpass export, `aeroway=runway`), used only within 1.5 km of the
  aerodrome and when its direction agrees within 10 degrees with openAIP's runway; always "Check with airfield", no length shown.
- Tests: `python3 tests/py/test_uk_aip_runways.py`, `node tests/runways.test.mjs`.

## Aerodrome layout (taxiways, aprons, buildings): `data/uk-aerodromes.js`

Shown on the 1:500,000, Satellite, Simple and Radio sim tabs from zoom 12.5 (the same as the runways), in a pane under the AIP runways.
Source: OpenStreetMap aeroway data (© OpenStreetMap contributors, ODbL). **Not official: "OpenStreetMap, not official / Check with airfield".**
Nothing is copied or traced from CAA / AIP charts.

1. `server/fetch-osm-aerodromes.sh <name> "<s,w,n,e>"` downloads one Overpass tile (ways with `aeroway=taxiway|taxilane|apron|aerodrome|terminal|hangar|control_tower`, `building=hangar`, relations for aerodrome/apron/terminal, nodes for `holding_position`/`control_tower`). The build used 24 tiles of 2° × 3° covering Great Britain and Northern Ireland, saved as `t_<south>_<west>.json` (overpass.openstreetmap.fr, 4 Dec 2026).
2. `python3 server/uk_osm_aerodromes.py <tile dir> data/uk-aerodromes.js` attaches every feature to the nearest chart aerodrome (within 3.5 km; the boundary to the aerodrome it contains), simplifies the geometry (Douglas–Peucker: taxiways 2 m, aprons 2.2 m, buildings 0.9 m, boundary 5 m), drops buildings under 12 m², and writes integers in 1e-5° (about 1 m) as deltas from the aerodrome, about 530 KB (about 190 KB gzipped).
3. `js/aerodromes.js` decodes and styles it. Taxiway surface is `p` (hard), `g` (grass / unpaved) or `u` (not mapped: drawn grey, no centreline, never assumed hard). Width is the mapped width, else 15 m, never thinner than 3 px.

Tests: `node tests/aerodromes.test.mjs`, `python3 tests/py/test_uk_osm_aerodromes.py`.

## Windsocks: `data/uk-windsocks.js`

Shown from zoom 13.5 on the 1:500,000, Satellite, Simple and Radio sim tabs, only at a precise OpenStreetMap node (`aeroway=windsock` or `man_made=windsock`). **Not official: "OpenStreetMap, not official / Check with airfield".** Nothing is guessed or placed at a typical spot.

1. Overpass: nodes only, saved as `data-src/osm_windsock/gb.json` (4 Dec 2026).
2. `python3 server/uk_osm_windsocks.py <json> data/uk-windsocks.js` keeps a node only when it is inside the aerodrome's OpenStreetMap boundary (or, with no boundary, within 600 m of the aerodrome), and its tags do not say the location is approximate, relocated or uncertain. A short list of ids is excluded after a check against the satellite photograph.

Tests: `node tests/aerodromes.test.mjs`, `python3 tests/py/test_uk_osm_windsocks.py`.
