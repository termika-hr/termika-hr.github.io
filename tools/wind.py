#!/usr/bin/env python3
"""Wind field for Termika's map streamlines -> data/wind/icon-<level>.json.

The map used to fetch wind straight from Open-Meteo in every browser, and Open-Meteo's free
tier limits requests per internet connection (every grid point counts, so one field is 588 calls).
Here GitHub Actions fetches the field three times a day, after the 00, 06 and 12 UTC runs of ICON,
and publishes it as static files, so any number of users cost nothing extra.

Grid: 0.25° over Croatia (588 points), DWD ICON via Open-Meteo, levels 10 m / 925 / 850 /
700 hPa, 7 days, local hours 05–21. Winds are stored as u/v in units of 2 km/h, packed as
signed bytes in base64, layout [hour][point].

In the files: `generated` when they were downloaded, `run` the model run, `checked` when this tool last
found that they can stay (the app uses them for a few hours after that).

Usage: python3 tools/wind.py [--out-dir data/wind]
"""
import argparse, array, base64, datetime as dt, json, sys, urllib.parse
from pathlib import Path
from zoneinfo import ZoneInfo

from openmeteo import due, get_json, latest_run, moment, stamp, utcnow

ROOT = Path(__file__).resolve().parent.parent
TZ = ZoneInfo('Europe/Zagreb')
UA = 'termika-wind/1.0 (+https://termika-hr.github.io/)'
GRID = dict(lat0=42.0, lon0=13.0, dLat=0.25, dLon=0.25, nLat=21, nLon=28)
LEVELS = ['10m', '925', '850', '700']
HOURS = range(5, 22)          # local hours kept (the map only shows daylight)
UNIT = 2.0                    # km/h per stored step
CHUNK = 150                   # points per request, keeps URLs short
RUNS = 'dwd_icon_eu_native'   # the part of ICON whose runs are followed
SKIP = (18,)                  # this run comes at night and the next one by the morning

def level_vars(l):
    return ('wind_speed_10m', 'wind_direction_10m') if l == '10m' else (f'wind_speed_{l}hPa', f'wind_direction_{l}hPa')

def fetch(points):
    q = urllib.parse.urlencode({
        'latitude': ','.join(f'{p[0]:.2f}' for p in points), 'longitude': ','.join(f'{p[1]:.2f}' for p in points),
        'hourly': ','.join(v for l in LEVELS for v in level_vars(l)), 'models': 'icon_seamless',
        'forecast_days': 7, 'timezone': 'Europe/Zagreb', 'wind_speed_unit': 'kmh',
    })
    data = get_json('https://api.open-meteo.com/v1/forecast?' + q, UA)
    return data if isinstance(data, list) else [data]

def pack(values):
    """Clamp to signed bytes and return base64."""
    a = array.array('b', (max(-127, min(127, round(v / UNIT))) if v is not None else -128 for v in values))
    return base64.b64encode(a.tobytes()).decode('ascii')

def uv(ws, wd):
    import math
    if ws is None or wd is None:
        return None, None
    r = math.radians(wd)  # direction the wind comes from
    return -ws * math.sin(r), -ws * math.cos(r)

def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--out-dir', default=str(ROOT / 'data' / 'wind'))
    ap.add_argument('--max-age-hours', help='no longer used (the workflow still gives it): the runs decide')
    args = ap.parse_args()
    out = Path(args.out_dir)
    files = {l: out / f'icon-{l}.json' for l in LEVELS}
    write = lambda l, doc: files[l].write_text(json.dumps(doc, separators=(',', ':')), encoding='utf-8')
    now = utcnow()
    latest, ready = latest_run(RUNS, UA) or (None, now)
    try:
        docs = {l: json.loads(f.read_text(encoding='utf-8')) for l, f in files.items()}
        old = docs[LEVELS[0]]
        why = due(moment(old['generated']), moment(old.get('run')), latest, now, SKIP)
        if not why or ready > now:  # nothing new, or not on all of Open-Meteo's servers yet: next time
            for l, doc in docs.items():
                write(l, {**doc, 'checked': stamp(now)})
            print(f"ICON wind: downloaded {old['generated']}, still current", file=sys.stderr)
            return
    except (OSError, ValueError, KeyError, TypeError):
        why = 'no usable files'

    g = GRID
    points = [(g['lat0'] + j * g['dLat'], g['lon0'] + i * g['dLon']) for j in range(g['nLat']) for i in range(g['nLon'])]
    locs = []
    for s in range(0, len(points), CHUNK):
        locs += fetch(points[s:s + CHUNK])
    # Open-Meteo labels the whole answer with today's UTC offset; in the week before the clocks change the
    # hours after the change would be an hour off (labelFix in js/meteo.js does the same for the forecasts).
    off = dt.timedelta(seconds=locs[0].get('utc_offset_seconds', 0))
    times_all = [(dt.datetime.fromisoformat(t).replace(tzinfo=dt.timezone.utc) - off).astimezone(TZ).strftime('%Y-%m-%dT%H:%M')
                 for t in locs[0]['hourly']['time']]
    keep = [t for t, ts in enumerate(times_all) if int(ts[11:13]) in HOURS]
    times = [times_all[t] for t in keep]
    out.mkdir(parents=True, exist_ok=True)
    generated = stamp(utcnow())
    for l in LEVELS:
        vs, vd = level_vars(l)
        us, vv = [], []
        for t in keep:
            for loc in locs:
                u, v = uv(loc['hourly'][vs][t], loc['hourly'][vd][t])
                us.append(u); vv.append(v)
        write(l, {'source': 'DWD ICON via Open-Meteo', 'generated': generated, 'run': stamp(latest if ready <= now else None),
                  'checked': generated, 'level': l, 'unit': UNIT, 'grid': g, 'times': times, 'u': pack(us), 'v': pack(vv)})
    print(f'ICON wind: {why} -> {len(points)} points, {len(times)} hours, {len(LEVELS)} levels', file=sys.stderr)

if __name__ == '__main__':
    main()
