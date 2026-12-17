#!/usr/bin/env python3
"""Forecast for all built-in launches, prepared once for everyone -> data/ov/<model>.json.

Every phone used to download the forecast for all sites from Open-Meteo itself: 184 to 308 of the
600 calls a minute and 10,000 a day it takes free from one internet connection, on every model
switch and refresh, and on mobile networks hundreds of phones share one address. Here GitHub Actions
downloads every Open-Meteo model of the app and publishes it with the site, so the list and the map
cost a pilot no calls at all.

A model is downloaded only when it has a new run (RUNS below; openmeteo.py says how that is known),
or whole when its columns changed. Launches added or moved since are downloaded alone. A file that
isn't in data/ov yet is first taken from the site, as published last.

The request is exactly the app's (js/meteo.js forecastUrl: same variables, levels, elevation,
7 days, local time, km/h), so the app parses the file as if it came from Open-Meteo. The models and
their columns are read from js/meteo.js and the sites from js/sites.js, so nothing drifts.

In the file: `generated` when it was downloaded, `run` the model run it comes from, `checked` when this
tool last found that it can stay. The app uses a file checked within the last hours and otherwise asks
Open-Meteo itself.

Usage: python3 tools/overview.py [--models chmi_aladin_seamless,icon_seamless] [--out-dir data/ov]
"""
import argparse, gzip, json, re, sys, time, urllib.parse, urllib.request
from pathlib import Path

import openmeteo
from openmeteo import get_json, moment, stamp, utcnow

ROOT = Path(__file__).resolve().parent.parent
UA = 'termika-overview/1.0 (+https://termika-hr.github.io/)'
PUBLISHED = 'https://termika-hr.github.io/data/ov/'
openmeteo.BUDGET = 600  # s: all eight models take about 2,000 calls, so four of Open-Meteo's minutes, and a new run up to 10

# For each model, the main ones first: the folder whose runs are followed (for a "seamless" model the one
# Croatia's first days rest on) and the runs that aren't downloaded. Those come late in the evening or at
# night, and the next one replaces them by the morning. Usual arrival, UTC, measured on 8-17 December 2026:
#   ALADIN-CE 5:00 11:55 16:50 24:00     ICON     4:35 10:05 16:40 21:30     ICON-2I 2:05 14:05
#   ARPEGE    4:00 10:30 15:50 (22:30)   UKMO     7:35 13:05 (19:25) 1:00    ECMWF   8:05 13:10 (20:05) 1:05
#   GFS       5:45 11:45 18:20 (0:20)    HARMONIE every hour, 2 h 35 min after its start (18-23 left out)
RUNS = {
    'chmi_aladin_seamless': ('chmi_aladin_central_europe_2km', ()),
    'icon_seamless': ('dwd_icon_eu_native', ()),
    'italia_meteo_arpae_icon_2i': ('italia_meteo_arpae_icon_2i', ()),
    'knmi_harmonie_arome_europe': ('knmi_harmonie_arome_europe', (18,)),
    'meteofrance_arpege_europe': ('meteofrance_arpege_europe', (18,)),
    'ukmo_seamless': ('ukmo_global_deterministic_10km', (12,)),
    'ecmwf_ifs025': ('ecmwf_ifs025', (12,)),
    'gfs_seamless': ('ncep_gfs025', (18,)),
}

def js_list(text, name):
    """The strings and numbers of a one-level array in js/meteo.js, all as text."""
    m = re.search(name + r'\s*[=:] \[(.*?)\]', text, re.S)
    return [a or b for a, b in re.findall(r"'([^']+)'|(\d+)", m.group(1))] if m else None

def read_models():
    """{model: its columns} for every Open-Meteo model of the app (js/meteo.js MODELS, hourlyVars)."""
    src = (ROOT / 'js' / 'meteo.js').read_text(encoding='utf-8')
    surface, levels, level_vars = (js_list(src, r'const ' + n) for n in ('SURFACE_VARS', 'LEVELS', 'LEVEL_VARS'))
    block = re.search(r'export const MODELS = \{\n(.*?)\n\};', src, re.S)
    if not (surface and levels and level_vars and block):
        raise SystemExit('The variables or the models were not found in js/meteo.js')
    out = {}
    for model, info in re.findall(r'^  (\w+): \{ (.*) \},$', block.group(1), re.M):
        if 'local: true' in info: continue
        lacks = js_list(info, 'lacks') or []
        out[model] = [k for k in surface if k not in lacks] + [f'{k}_{l}hPa' for l in levels if l not in lacks for k in level_vars]
    return out

def read_sites():
    js = (ROOT / 'js' / 'sites.js').read_text(encoding='utf-8')
    out = []
    for block in re.findall(r'\{\s*\n\s*id:.*?\n\s*\},', js, re.S):
        i = re.search(r"id: '([^']+)'", block)
        g = re.search(r'lat: ([\d.]+), lon: ([\d.]+), elev: (\d+)', block)
        if i and g: out.append(dict(id=i.group(1), lat=float(g.group(1)), lon=float(g.group(2)), elev=int(g.group(3))))
    return out

def key(s):
    """What makes two forecasts the same request: the place and height (as the app formats them)."""
    return f"{s['lat']:.4f},{s['lon']:.4f},{s['elev']}"

def calls(sites, hourly):
    """What Open-Meteo counts for a download: a tenth of the columns (with sunrise and sunset) for each place, at least 1."""
    return len(sites) * max(1, (len(hourly) + 2) / 10)

def fetch(sites, model, hourly):
    q = urllib.parse.urlencode({
        'latitude': ','.join(f"{s['lat']:.4f}" for s in sites), 'longitude': ','.join(f"{s['lon']:.4f}" for s in sites),
        'elevation': ','.join(str(s['elev']) for s in sites), 'hourly': ','.join(hourly), 'daily': 'sunrise,sunset',
        'models': model, 'forecast_days': 7, 'timezone': 'auto', 'wind_speed_unit': 'kmh',
    })
    data = get_json('https://api.open-meteo.com/v1/forecast?' + q, UA)
    data = data if isinstance(data, list) else [data]
    if len(data) != len(sites):
        raise RuntimeError(f'{len(data)} places came for {len(sites)} launches')
    if all(v is None for loc in data for v in loc['hourly']['temperature_2m']):
        raise RuntimeError('the answer holds no values')
    return data

def take_published(path):
    """Put the file published last in place when it isn't there (the workflow itself only keeps ALADIN-CE and ICON)."""
    if path.exists(): return
    try:
        req = urllib.request.Request(PUBLISHED + path.name, headers={'User-Agent': UA, 'Accept-Encoding': 'gzip'})
        with urllib.request.urlopen(req, timeout=60) as res:
            body = res.read()
            path.write_bytes(gzip.decompress(body) if res.headers.get('Content-Encoding') == 'gzip' else body)
    except Exception as e:  # not published yet (404), or the site can't be reached
        print(f'{path.name}: not taken from the site ({e})', file=sys.stderr)

def load(path, hourly):
    """The file published last, or None when it is missing, damaged or has other columns."""
    try:
        doc = json.loads(path.read_text(encoding='utf-8'))
        if set(doc['raw'][0]['hourly']) != {'time', *hourly}: return None
        return dict(generated=moment(doc['generated']), run=moment(doc.get('run')), raw=dict(zip(doc['keys'], doc['raw'])))
    except (OSError, ValueError, KeyError, IndexError, TypeError):
        return None

def save(path, model, sites, raw, generated, run):
    doc = {'model': model, 'generated': stamp(generated), 'run': stamp(run), 'checked': stamp(utcnow()),
           'ids': [s['id'] for s in sites], 'keys': [key(s) for s in sites], 'raw': [raw[key(s)] for s in sites]}
    path.write_text(json.dumps(doc, separators=(',', ':')), encoding='utf-8')

def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--models', help='only these, separated by commas')
    ap.add_argument('--out-dir', default=str(ROOT / 'data' / 'ov'))
    ap.add_argument('--max-age-hours', help='no longer used (the workflow still gives it): the runs decide')
    args = ap.parse_args()
    say = lambda text: print(text, file=sys.stderr, flush=True)
    models = read_models()
    wanted = args.models.split(',') if args.models else sorted(models, key=lambda m: list(RUNS).index(m) if m in RUNS else len(RUNS))
    for m in set(RUNS) - set(models):
        say(f'{m}: not found in js/meteo.js, so it is not prepared')
    out_dir = Path(args.out_dir); out_dir.mkdir(parents=True, exist_ok=True)
    for model in wanted:  # all of them first, so none disappears from the site if something fails later
        take_published(out_dir / f'{model}.json')
    sites, now = read_sites(), utcnow()

    jobs = []
    for model in wanted:
        hourly, path = models[model], out_dir / f'{model}.json'
        folder, skip = RUNS.get(model, (None, ()))
        latest, ready = (folder and openmeteo.latest_run(folder, UA)) or (None, now)
        old = load(path, hourly)
        why = openmeteo.due(old['generated'], old['run'], latest, now, skip) if old else 'no file with these columns'
        if why:  # everything from the newest run
            jobs.append(dict(model=model, sites=sites, raw={}, run=latest, ready=ready, generated=None, why=why))
            continue
        new = [s for s in sites if key(s) not in old['raw']]
        if new:  # the rest stays as it is
            jobs.append(dict(model=model, sites=new, raw=old['raw'], run=old['run'], ready=now, generated=old['generated'],
                             why='new: ' + ', '.join(s['id'] for s in new)))
            continue
        save(path, model, sites, old['raw'], old['generated'], old['run'])
        say(f"{model}: downloaded {stamp(old['generated'])}, still current")

    spent = 0
    jobs.sort(key=lambda j: max(j['ready'], now))  # a run that is only just arriving goes last
    for j in jobs:
        model, hourly = j['model'], models[j['model']]
        wait = (j['ready'] - utcnow()).total_seconds()
        if not openmeteo.time_for(max(wait, 0)):
            say(f"{model}: {j['why']}, but {'not on all servers yet' if wait > 0 else 'no time is left'}; next time")
            continue
        if wait > 0:
            say(f"{model}: {j['why']}; all servers will have it in {wait:.0f} s")
            time.sleep(wait)
        try:
            data = fetch(j['sites'], model, hourly)
        except Exception as e:  # the previous file stays, with its old `checked`
            say(f'{model} failed: {e}')
            continue
        spent += calls(j['sites'], hourly)
        j['raw'].update((key(s), loc) for s, loc in zip(j['sites'], data))
        path = out_dir / f'{model}.json'
        save(path, model, sites, j['raw'], j['generated'] or utcnow(), j['run'])
        say(f"{model}: {j['why']} -> {len(j['sites'])} launches, {path.stat().st_size // 1024} kB")
    say(f'About {spent:.0f} of the 10,000 calls Open-Meteo gives free in a day')

if __name__ == '__main__':
    main()
