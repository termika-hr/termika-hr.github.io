"""Requests to Open-Meteo for the tools that prepare data in GitHub Actions (overview.py, wind.py).

What goes wrong there, seen in the Actions logs:
- New connections often hang before the TLS handshake ends, and then nothing more comes (5 of 7 runs on
  1-2 December 2026; 8 of about 30 connections on 17 December, when ICON and GFS were given up after three
  tries). Nothing has been asked by then, so another try costs only time: a connection gets HANG seconds
  and is tried again until the tool's time is up. One that works stays open for the next requests.
- Open-Meteo takes 600 calls a minute free from one address, and the wind field with one model is already
  more. A refused request (HTTP 429) costs nothing, so the tool waits until the minute opens
  (X-RateLimit-Reset) and asks again, as often as its time allows. Hour and day limits are not waited for.
- An answer that doesn't come, breaks off or is a server error may have cost calls: three tries in all.
Nothing is tried again once a tool has run for BUDGET seconds, so the job stays inside its time limit.

When to download at all: Open-Meteo is free up to 10,000 calls a day (300,000 a month). With eight models
for every launch a fixed rhythm of two hours would take about 33,000. But a model has something new only
2-4 times a day, so the tools ask which run is the newest (latest_run, which costs nothing) and download
only when there is one (due). How much that takes is in README.md, "Open-Meteo's limits".
"""
import datetime as dt, http.client, json, ssl, sys, time, urllib.parse

START = time.monotonic()
BUDGET = 240  # seconds; the first try of a request always runs
HANG = 8      # seconds for a new connection, which normally takes less than one
KEEP = 70     # seconds an idle connection is used again (theirs was still open after that on 2026-12-17)

_open = None  # the connection the last request left open, and since when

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
            status, headers, body = ask(url, user_agent, 20)
            if status in (301, 302, 307, 308):
                status, headers, body = ask(urllib.parse.urljoin(url, headers['Location']), user_agent, 20)
            if status != 200:
                raise ValueError(f'HTTP {status}')
            d = json.loads(body)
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

def connect(host, port):
    """A new connection, ready for a request."""
    while True:
        conn = http.client.HTTPSConnection(host, port, timeout=HANG)
        try:
            conn.connect()  # TCP and the TLS handshake
            return conn
        except OSError as e:
            conn.close()
            if not time_for(2 + HANG):
                raise
            print(f'Open-Meteo: no connection ({e}); trying again', file=sys.stderr)
            time.sleep(2)

def ask(url, user_agent, read):
    """One GET request, over the connection that is still open if there is one: (status, headers, body)."""
    global _open
    u = urllib.parse.urlsplit(url)
    (conn, since), _open = _open or (None, 0), None
    if conn and (conn.host != u.hostname or time.monotonic() - since > KEEP):
        conn.close()
        conn = None
    while True:
        kept = conn is not None
        conn = conn or connect(u.hostname, u.port or 443)
        try:
            conn.sock.settimeout(read)
            conn.request('GET', u.path + ('?' + u.query if u.query else ''),
                         headers={'User-Agent': user_agent, 'Accept': 'application/json'})
            res = conn.getresponse()
        except (ConnectionError, ssl.SSLError):
            conn.close()
            if not kept:
                raise
            conn = None  # they had closed it in the meantime: once more, with a new one
            continue
        body = res.read()
        if conn.sock:  # gone when the answer says that they close it
            _open = conn, time.monotonic()
        return res.status, res.headers, body

def get_json(url, user_agent, tries=3, read=180):
    """GET a JSON document from Open-Meteo, trying again as described above."""
    failed, refused = 0, False
    while True:
        wait = 5.0
        try:
            status, headers, body = ask(url, user_agent, read)  # an answer for 46 places can take a while to start
            if status == 200:
                return json.loads(body)
            try:
                reason = str(json.loads(body).get('reason', ''))
            except (ValueError, AttributeError):
                reason = body[:200].decode('utf-8', 'replace')
            problem = f'HTTP {status}: {reason}'
            if status == 429 and ('minute' in reason.lower() or 'concurrent' in reason.lower()):
                wait = wait_for_reset(None if refused else headers.get('X-RateLimit-Reset'))  # refused again: a whole minute
                refused = True
            elif status >= 500:
                failed += 1
            else:
                raise RuntimeError(problem)
        except (OSError, http.client.HTTPException, ValueError) as e:  # timeouts, resets, cut-off answers
            failed += 1
            problem = str(e) or type(e).__name__
        if failed == tries or not time_for(wait):
            raise RuntimeError(problem)
        print(f'Open-Meteo: {problem}; trying again in {wait:.0f} s', file=sys.stderr)
        time.sleep(wait)
