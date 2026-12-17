# Termika

Prognoza za paragliding u Hrvatskoj · Paragliding forecast for Croatia (HR / EN). Free, no account, no ads.

**App:** https://termika-hr.github.io/ (on a phone: browser menu → “Add to Home screen”)

## What it does

- **List:** a 7-day go / caution / no-go grid for every launch, plus "where you can fly" for any day, with a 1–5 star day rating.
- **Map:**
  - launches coloured for the chosen day or hour
  - kk7 thermal hotspots for the time of day
  - live wind stations
  - tap anywhere for a forecast at that point, or save it as your own site
- **Site page:**
  - **Day summary:** safe window, thermal top and cumulus base, thermal strength (w*), daylight hours.
  - **Reliability:**
    - model agreement (how many of the models that reach the day say flyable)
    - ECMWF ensemble probability (51 members) for each hour
  - **Ground wetness:** wet, damp or dry at 10:00 from a small rain-minus-evaporation bucket (ICON, 5 past days).
  - **Live conditions:** club stations on the launches (flumen.club network by PJK Flumen, used with the clubs' permission, read live from the browser via `js/clubstations.js`), the nearest DHMZ stations, airport METARs, Slovenian ARSO automatic stations and OpenWindMap (Pioupiou) launch stations.
  - **Hourly table:** launch wind, gusts, the strongest wind aloft, 850/700 hPa winds, cloud, rain, CAPE.
  - **Conditions by altitude:** wind at each height through the day, with the thermal layer and cloud marked.
  - **Sounding and stability:** a sounding chart plus stability, inversions and freezing level.
  - **Model comparison:** 9 models (ICON-2I, ALADIN-CE, ALADIN-SI, ICON, HARMONIE-AROME, ARPEGE, UKMO, ECMWF, GFS); click one to see all its data.
  - **ALADIN-CE:** the ALADIN model run by the Czech ČHMÚ at 2.3 km over Central Europe (all of Croatia), via Open-Meteo; after about 72 h Open-Meteo continues it with ECMWF 9 km. Its CAPE comes from a different parcel definition (2–3× what its own profile gives, also at night), so Termika computes CAPE from the model profile instead (`parcelCape` in `js/meteo.js`).
  - **Airspace layer:** CTR, TMA, restricted/danger/prohibited areas, TMZ/RMZ, TRA/TSA starting below 3000 m from [openAIP](https://www.openaip.net) (CC BY-NC 4.0), refreshed daily by `tools/airspace.py` (needs the `OPENAIP_API_KEY` Actions secret). Bookable areas (D/TRA/TSA, e.g. the LDD/LDTR/LDTS grid) are drawn on request and marked. Tap the map to list the airspace at that point; each site page lists the airspace above the launch.
  - **Links:** radar, satellite, lightning, airspace, AMC airspace bookings, kk7.
- **Limits:** student, licensed pilot, or your own limits.

## How it runs

It is a static web app (PWA), with no build step and no server.
- **The list and the map** use forecasts prepared by GitHub for all eight Open-Meteo models (`tools/overview.py`, below). The browser itself asks Open-Meteo for the site pages (all models of one launch, the ensemble, ground wetness) and for the pilot's own sites, and for a whole model only when the prepared file is missing or wasn't checked for 5 hours.
- **Prepared data:** a GitHub Actions workflow (`.github/workflows/pages.yml`) fetches what browsers can't, or what would cost every visitor the same requests, and redeploys the site. It is scheduled every 15 minutes; GitHub skips most of those runs, so the worker also starts it every 2 hours. The parts:
  - `worker/`: a Cloudflare Worker (free plan) that gathers DHMZ, METAR, ARSO and OpenWindMap every 10 minutes into KV and serves `/obs.json` with CORS; the app reads it first. Deploy from `worker/` with `CLOUDFLARE_ACCOUNT_ID=… npx wrangler deploy`.
  - `tools/obs.py`: the same stations → `data/obs.json` on every GitHub run, as the fallback
  - `tools/aladin_si.py`: ARSO ALADIN-SI GRIB, launch sites only, fetched only when a new run is out → `data/aladin-si.json`
  - `tools/overview.py`: the eight Open-Meteo models for all launches, each when it has a new run → `data/ov/`
  - `tools/wind.py`: ICON wind field for the map's streamlines, after three of its runs a day → `data/wind/`
  - `tools/openmeteo.py`: the requests of these two to Open-Meteo. They go to its European server, which has new runs earlier and answers faster than the American ones, where GitHub's machines would end up.
- **Visit counter:** the app sends one ping per page view to the same worker (`/hit`; nothing when the browser has Do Not Track or GPC on). The worker keeps daily totals in the D1 database `termika-stats` (EU jurisdiction; tables in `worker/schema.sql`). It stores no IP addresses, but the counting is pseudonymous rather than anonymous: see `SECURITY.md`. The totals are at `https://termika-obs.termika.workers.dev/stats?k=<key>`; the key is the worker secret `STATS_KEY` (a new one: `npx wrangler secret put STATS_KEY` in `worker/`, which goes live at once).
- **DHMZ's ALADIN-HR** has no open data (GRIB only for a fee), so each site page links to its maps on meteo.hr.

## Open-Meteo's limits

Free use allows 600 calls a minute, 5,000 an hour, 10,000 a day and 300,000 a month, which is 9,677 a day on average. One place with up to 10 columns is one call, and more columns count in proportion (checked on 2026-12-17). GitHub's machines change their address all the time, so nothing would stop the tools from taking more; keeping within the terms is up to them.

So a model is downloaded only when it has a new run, which Open-Meteo's free metadata shows, and without the columns that are always empty for it (`lacks` in `js/meteo.js`). With 46 launches:

| | Calls each time | Runs downloaded (UTC) | Calls a day |
|---|---|---|---|
| ALADIN-CE | 262 | 00, 06, 12, 18 | 1,049 |
| ICON | 304 | 00, 06, 12, 18 | 1,214 |
| ICON-2I | 184 | 00, 12 | 368 |
| HARMONIE | 184 | 3 of 24 | 552 |
| ARPEGE | 271 | 00, 06, 12 | 814 |
| UKMO | 304 | 00, 06, 18 | 911 |
| ECMWF | 212 | 00, 06, 18 | 635 |
| GFS | 308 | 00, 06, 12 | 925 |
| Wind field (ICON) | 588 | 00, 06, 12 | 1,764 |
| **Together** | | | **8,232** |

- The runs left out come late in the evening or at night, and the next one replaces them by the morning.
- Each further launch adds about 141 calls a day, so there is room for about 10 more. After that, fetch the wind field or some model less often.
- A new or moved launch is downloaded alone (44 calls for all models). A change of columns downloads that model whole.

## How an hour is rated

The rules are in `scoreHour` in `js/meteo.js` and explained in the app ("How Termika works it out"). Checked against measurements on 2026-12-12:

- **Wind aloft** counts up to the top of thermals a pilot can use (from 1 m/s), and at least up to 200 m above the launch. It used to be at least 800 m, which made calm winter days red because of wind nobody could climb into.
- **Gusts** are those of the hour itself: most models give the strongest gust of the hour *before* the label (`gustPast`). In sunshine ALADIN-CE, ICON and ICON-2I put gusts too far above the mean wind, so a quarter of that difference is taken off (`gustSun`; compared with three ARSO mountain stations, April to June 2026).
- **Daylight:** whole hours from half an hour after sunrise; the last one ends by sunset.
- **Strahinjčica and Ravna gora** (`windy` in `js/sites.js`) keep the older, stricter rules: the club stations there measured more than twice the wind of the forecast.

## Run locally

```
python3 tools/aladin_si.py        # optional: latest ALADIN-SI run (32 MB download)
python3 tools/obs.py              # optional: live stations
python3 tools/overview.py         # optional: the list's forecast (starts from the files published last)
python3 -m http.server 8765
```
Open http://localhost:8765.

## Files

- `js/meteo.js`: Open-Meteo requests, sounding physics, flyability rules (limits in `PROFILES`), day rating, stability, ensemble probability
- `js/sites.js`: built-in launches with sources; `check: true` = direction not confirmed by a source, `pro` = experienced pilots only, `closed` = closed to individual flying, `windy` = the models give far too little wind there
- `js/clubstations.js`: live club stations on the launches
- `js/app.js`: interface (list, map, site page, settings, sharing)
- `js/map.js`: Leaflet map, loaded on first use
- `js/theme.js`: applies the saved light/dark theme before the page paints
- `vendor/leaflet/`: Leaflet 1.9.4, unchanged from the npm package (BSD-2-Clause, see its `LICENSE`)
- `js/i18n.js`: Croatian and English text
- `tools/`: data scripts for GitHub Actions (Python standard library only)
- `sw.js`, `manifest.webmanifest`: offline support and home-screen install. Raise `CACHE` in `sw.js` with every release; that is what stores the new files on phones
- `fonts/`: Barlow and Barlow Condensed (SIL Open Font License, see `fonts/OFL.txt`)
- `SECURITY.md`: how Termika is protected and how to report a security problem

## Data and sources

- **Weather:** [Open-Meteo](https://open-meteo.com/) (CC BY 4.0). The free Open-Meteo API is for non-commercial use.
  - Forecast models: ČHMÚ ALADIN, ItaliaMeteo ICON-2I, DWD ICON, KNMI HARMONIE-AROME, Météo-France ARPEGE, UK Met Office, ECMWF IFS 0.25°, NOAA GFS.
  - Ensemble: ECMWF ENS.
- **ALADIN-SI:** vir: ARSO (Agencija Republike Slovenije za okolje), [meteo.arso.gov.si](https://meteo.arso.gov.si/).
- **Live stations:** izvor: DHMZ ([meteo.hr](https://meteo.hr/)); METAR via NOAA Aviation Weather Center; Slovenian automatic stations: vir ARSO; Wind data (c) contributors of the OpenWindMap wind network <https://www.openwindmap.org> (Community License).
- **Thermal maps:** [thermal.kk7.ch](https://thermal.kk7.ch/) (CC BY-NC-SA 4.0, non-commercial use).
- **Base maps:** OpenTopoMap (CC-BY-SA), © OpenStreetMap contributors.
- **Launches:**
  - Coordinates: HR XC liga waypoints (airtribune.com), the Nubigena school's list of flying sites, and the flumen.club club station network (PJK Flumen) for ten launches added on 2026-11-20 (Plešivica, Jugovec, Korija, Grobnik – Žbelac, Duplja, Gašparac, Bjelopolje, Libinje, Poštak, Visočica).
  - Directions: on launches with a club station, the clubs' own directions from the flumen.club network (used with permission); otherwise HR XC liga, istra.hr, visitsinj.hr, lepoglava-info.hr, visitkrizevci.hr, Nubigena. Visočica: from the terrain, to be confirmed.
  - [ZK Aerotika](https://www.zkaerotika.hr/) (Zagreb) lists good (green) and marginal (yellow) directions for eight launches on its Meteo page. Compared on 2026-11-28, they match Termika's for Ravna gora (both launches), Bjelopolje, Tribalj and Gašparac, and those site pages cite it. They differ for Japetić, Kalnik and Ivanščica, which keep the directions of the club whose station is on the launch. Its "Buzet" names no launch.
  - CCAA (HACZ) Infolist "Parajedriličarstvo" (2013): approved launch sites; ten launches added from it on 2026-11-22 (Sljeme – Glistin, Mali Kalnik, Pliš, Lič, Učka – vrh, Svilaja, Omiš – Borak, Biokovo – Pržinovac and Miletin Bor, Hum on Vis) and Greda's directions (S, SW). Where it gives no direction, or its position doesn't match the terrain, the site is marked 'check'.
  - Five launches added on 2026-12-17: Kaštelir (position and height: paragliding.hr; direction: [GoHanggliding wiki](https://gohanggliding.net/), GFDL), Motovun (position, directions and rules: [PJK Paragliding Istra](https://www.istraparagliding.com/visiting-pilots.html)), Brest pod Učkom (GoHanggliding wiki), and Breg (Labin) and Preseka (position: © [OpenStreetMap](https://www.openstreetmap.org/copyright) contributors, ODbL; direction from a terrain model, marked 'check'). Nothing was taken from Paragliding Map, whose terms forbid it.
  - Heights of the school sites: Copernicus 90 m terrain model.

Termika helps with planning. The decision to fly is made at launch.
