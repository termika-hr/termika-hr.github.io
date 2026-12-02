"""Requests to Open-Meteo for the tools that prepare data in GitHub Actions (overview.py, wind.py).

What went wrong there (Actions logs of 1-2 December 2026, 5 of 7 runs):
- The first connection to Open-Meteo in a run sometimes didn't finish its TLS handshake. The
  request then hung until its timeout (2-3 minutes) and that file wasn't refreshed, though the
  next request of the same run went through. Now the handshake gets 20 seconds, and a request
  that hangs or breaks off is tried again.
- In runs that also fetched the wind field, the second model was refused with HTTP 429. Open-Meteo
  counts requests by weight: the wind field weighs 588 and the forecast of all launches about 275
  per model, so the wind field and the first model came to 863 in one minute, more than the 600
  a minute it takes free from one address (the log showed only "HTTP 429"; the reason is printed
  from now on). A refused request costs nothing, so now the tool waits until the minute opens
  (X-RateLimit-Reset) and asks again. Hour and day limits are not waited for.
Retries stop once a tool has run for BUDGET seconds, so the job stays well inside its 25 minutes.
"""
import http.client, json, sys, time, urllib.parse

START = time.monotonic()
BUDGET = 240  # seconds; the first try of a request always runs

def wait_for_reset(reset, now=None):
    """Seconds until the window named by X-RateLimit-Reset (Unix seconds) opens, plus a margin."""
    now = time.time() if now is None else now
    try:
        left = float(reset) - now
    except (TypeError, ValueError):
        left = 60.0
    return min(max(left, 0.0) + 2.0, 65.0)

def again(attempt, tries, wait):
    """Whether to try once more after waiting `wait` seconds."""
    return attempt < tries and time.monotonic() - START + wait < BUDGET

def get_json(url, user_agent, tries=3, handshake=20, read=180):
    """GET a JSON document from Open-Meteo, trying again as described above."""
    u = urllib.parse.urlsplit(url)
    path = u.path + ('?' + u.query if u.query else '')
    for attempt in range(1, tries + 1):
        conn = http.client.HTTPSConnection(u.hostname, u.port or 443, timeout=handshake)
        try:
            conn.connect()               # TCP and TLS handshake: these get `handshake` seconds
            conn.sock.settimeout(read)   # the answer for 41 places can take a while to start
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
