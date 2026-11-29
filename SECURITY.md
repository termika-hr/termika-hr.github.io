# Security

Termika is a static web app. It has no accounts and no passwords. Settings and a pilot's own sites stay in
their browser (localStorage). The only thing a server keeps are visit counts (see below).

## Reporting a problem

If you find a way to make Termika run foreign code, show false data, or anything else that could put
a pilot at risk, please report it privately: **Report a vulnerability** on
<https://github.com/termika-hr/termika-hr.github.io/security>. Please don't open a public issue for it.

Sigurnosni problem prijavi privatno, putem **Report a vulnerability** na gornjoj poveznici, a ne kao javni issue.

## How Termika is protected

- **Content-Security-Policy** (in `index.html`): scripts run only from Termika itself, and the page
  talks only to the data and map servers it uses. Add a new server there, or the browser blocks it.
- **Escaping:** values from outside (forecasts, stations, airspace, launches, the pilot's own sites) go through
  `esc()` in `js/app.js` before they are shown. Forecast numbers and times are also checked on arrival
  (`parseLocation` in `js/meteo.js`): what isn't a number or a time counts as missing.
- **No code from CDNs:** Leaflet is served from `vendor/leaflet/`. It is version 1.9.4, byte for byte the npm
  package (tarball sha512 `nxS1ynzJOmOlHp+iL3FyWqK89GtNL8U8rvlMOsQdTTssxZwCXh8N2NB3GDQOL+YR3XnWyZAxwQixURb+FA74PA==`).
- **No framing:** Termika refuses to run inside another site's frame (clickjacking).
- **GitHub Actions:** the build job can only read the repository; only the deploy job may publish.
  Actions are pinned to full commit SHAs, and Dependabot proposes updates monthly.
- **Secrets** (the openAIP key, the worker's GitHub token) live only in GitHub and Cloudflare secret
  storage, never in the repository.
- **Worker** (`worker/`): `/obs.json` is read-only, and requests never reach the data sources (only the cron does).
  `/hit` adds one to the visit counts. `/stats` needs a secret key (`STATS_KEY`), runs no scripts and is not indexed.
  Request logging is off (`wrangler.toml`). `/obs.json` and `/hit` are open to anyone, so a script can fake visits
  or use up the free daily quota; the app then takes the station copy published on GitHub.
- **Visit counter** (`worker/src/stats.js`): pseudonymous, not anonymous. No cookies, and no IP address is stored. A
  visitor is a hash of IP address and browser with a secret random number of the day. While the day lasts, whoever
  runs the worker could test whether a known address is among the hashes. The secret number expires 1–2 hours after
  the day ends; the hashes are deleted within the hour. D1 can restore deleted rows for 7 days (Time Travel, free
  plan), which is why the secret number is kept in KV instead. Browsers with Do Not Track or Global Privacy Control
  send nothing. The counts are in a D1 database in the EU jurisdiction; the worker itself runs wherever Cloudflare
  receives the request.
