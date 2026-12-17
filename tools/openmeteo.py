"""Requests to Open-Meteo for the tools that prepare data in GitHub Actions (overview.py, wind.py).

What went wrong there (Actions logs of 1-2 December 2026, 5 of 7 runs):
- The first connection to Open-Meteo in a run sometimes didn't finish its TLS handshake. The
  request then hung until its timeout (2-3 minutes) and that file wasn't refreshed, though the
  next request of the same run went through. Now the handshake gets 20 seconds, and a request
  that hangs or breaks off is tried again.
- In runs that also fetched the wind field, the second model was refused with HTTP 429. Open-Meteo
  counts requests by weight: the wind field weighs 588 and the forecast of all launches weighed
  about 275 per model then, so the wind field and the first model came to 863 in one minute, more
  than the 600 a minute it takes free from one address (the log showed only "HTTP 429"; the reason
  is printed from now on). A refused request costs nothing, so now the tool waits until the minute
  opens (X-RateLimit-Reset) and asks again. Hour and day limits are not waited for.
Retries stop once a tool has run for BUDGET seconds, so the job stays well inside its time limit.

When to download at all: Open-Meteo is free up to 10,000 calls a day (300,000 a month). With eight models
for every launch a fixed rhythm of two hours would take about 33,000. But a model has something new only
2-4 times a day, so the tools ask which run is the newest (latest_run, which costs nothing) and download
only when there is one (due). How much that takes is in README.md, "Open-Meteo's limits".
"""
import datetime as dt, http.client, json, sys, time, urllib.parse, urllib.request

START = time.monotonic()
BUDGET = 240  # seconds; the first try of a request always runs

UTC = dt.timezone.utc
HOUR = dt.timedelta(hours=1)
STAMP = '%Y-%m-%dT%H:%MZ'  # how the prepared files write a moment
stamp = lambda t: t.strftime(STAMP) if t else None
moment = lambda s: dt.datetime.strptime(s, STAMP).replace(tzinfo=UTC) if s else None
utcnow = lambda: dt.datetime.now(UTC)

def latest_run(folder, user_agent):
    """The newest run of a model: (its start, the moment all of Open-Meteo's servers have it), or None
    when that can't be found out.

    Free: "API calls to the metadata API are not counted toward daily or monthly request limits". The
    10 minutes are theirs too. A folder that was renamed redirects to its new name (dwd_icon_eu ->
    dwd_icon_eu_native). Source: open-meteo.com/en/docs/model-updates, checked 2026-12-17.
    """
    url = f'https://api.open-meteo.com/data/{folder}/static/meta.json'
    for attempt in (1, 2):
        try:
            req = urllib.request.Request(url, headers={'User-Agent': user_agent, 'Accept': 'application/json'})
            with urllib.request.urlopen(req, timeout=20) as res:
                d = json.loads(res.read())
            at = lambda k: dt.datetime.fromtimestamp(d[k], UTC)
            return at('last_run_initialisation_time'), at('last_run_availability_time') + dt.timedelta(minutes=10)
        except (OSError, http.client.HTTPException, ValueError, KeyError, TypeError) as e:
            print(f'{folder}: newest run unknown ({e})', file=sys.stderr)
    return None

def due(generated, run, latest, now, skip=()):
    """Why prepared data should be downloaded again, or None while they can stay.

    generated, run: when they were downloaded and the run they come from; latest: the newest run (None:
    unknown). Runs are counted in blocks of 6 hours, because HARMONIE has one every hour and ICON every 3.
    skip: the blocks (0, 6, 12, 18 UTC) that aren't worth a download when the one before is there.
    """
    age = now - generated
    if latest is None or not 0 * HOUR <= now - latest <= 24 * HOUR:  # or the times stopped, as in the old ICON folders on 30 Nov 2026
        return 'newest run unknown, last download over 6 hours ago' if age > 6 * HOUR else None
    block = lambda t: int(t.timestamp() // 21600)
    behind = block(latest) - block(run) if run else None
    if run and behind <= 0:
        return None
    if behind == 1 and latest.hour // 6 * 6 in skip and age < 14 * HOUR:  # older than that: the run after it is late
        return None
    return f'run of {latest:%d.%m. %H} UTC'

def wait_for_reset(reset, now=None):
    """Seconds until the window named by X-RateLimit-Reset (Unix seconds) opens, plus a margin."""
    now = time.time() if now is None else now
    try:
        left = float(reset) - now
    except (TypeError, ValueError):
        left = 60.0
    return min(max(left, 0.0) + 2.0, 65.0)

def time_for(wait):
    """Whether a wait of so many seconds still fits into this tool's time."""
    return time.monotonic() - START + wait < BUDGET

def again(attempt, tries, wait):
    """Whether to try once more after waiting `wait` seconds."""
    return attempt < tries and time_for(wait)

def get_json(url, user_agent, tries=3, handshake=20, read=180):
    """GET a JSON document from Open-Meteo, trying again as described above."""
    u = urllib.parse.urlsplit(url)
    path = u.path + ('?' + u.query if u.query else '')
    for attempt in range(1, tries + 1):
        conn = http.client.HTTPSConnection(u.hostname, u.port or 443, timeout=handshake)
        try:
            conn.connect()               # TCP and TLS handshake: these get `handshake` seconds
            conn.sock.settimeout(read)   # the answer for 46 places can take a while to start
            conn.request('GET', path, headers={'User-Agent': user_agent, 'Accept': 'application/json'})
            res = conn.getresponse()
            body = res.read()
            if res.status == 200:
                return json.loads(body)
            try:
                reason = str(json.loads(body).get('reason', ''))
            except (ValueError, AttributeError):
                reason = body[:200].decode('utf-8', 'replace')
            short = 'minute' in reason.lower() or 'concurrent' in reason.lower()
            wait = wait_for_reset(res.getheader('X-RateLimit-Reset')) if res.status == 429 and short else 5.0
            if (res.status >= 500 or (res.status == 429 and short)) and again(attempt, tries, wait):
                print(f'Open-Meteo: HTTP {res.status} {reason} Trying again in {wait:.0f} s.', file=sys.stderr)
                time.sleep(wait)
                continue
            raise RuntimeError(f'HTTP {res.status}: {reason}')
        except (OSError, http.client.HTTPException, ValueError) as e:  # timeouts, resets, cut-off answers
            if not again(attempt, tries, 5.0):
                raise
            print(f'Open-Meteo request failed ({e}); trying again in 5 s', file=sys.stderr)
            time.sleep(5)
        finally:
            conn.close()
