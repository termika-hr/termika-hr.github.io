# Security

Termika is a static web app. It has no accounts, no passwords and no server that keeps user data.
Settings and a pilot's own sites stay in their browser (localStorage).

## Reporting a problem

If you find a way to make Termika run foreign code, show false data, or anything else that could put
a pilot at risk, please report it privately: **Report a vulnerability** on
<https://github.com/termika-hr/termika-hr.github.io/security>. Please don't open a public issue for it.

Sigurnosni problem prijavi privatno, putem **Report a vulnerability** na gornjoj poveznici, a ne kao javni issue.

## How Termika is protected

- **Content-Security-Policy** (in `index.html`): scripts run only from Termika itself, and the page
  talks only to the data and map servers it uses. Add a new server there, or the browser blocks it.
- **Escaping:** every text from a data source (station, airspace and site names) goes through `esc()` in
  `js/app.js` before it is shown.
- **No code from CDNs:** Leaflet is served from `vendor/leaflet/`. It is version 1.9.4, byte for byte the npm
  package (tarball sha512 `nxS1ynzJOmOlHp+iL3FyWqK89GtNL8U8rvlMOsQdTTssxZwCXh8N2NB3GDQOL+YR3XnWyZAxwQixURb+FA74PA==`).
- **No framing:** Termika refuses to run inside another site's frame (clickjacking).
- **GitHub Actions:** the build job can only read the repository; only the deploy job may publish.
  Actions are pinned to full commit SHAs, and Dependabot proposes updates monthly.
- **Secrets** (the openAIP key, the worker's GitHub token) live only in GitHub and Cloudflare secret
  storage, never in the repository.
- **Worker** (`worker/`): `/obs.json` is read-only, and requests never reach the data sources (only the cron does).
  `/hit` only adds one to anonymous counts. `/stats` needs a secret key (`STATS_KEY`), runs no scripts and is not indexed.
- **Visit counter** (`worker/src/stats.js`): no cookies, nothing stored on the visitor's device, no IP addresses kept.
  A visitor is a hash of IP address and browser with a random salt of the day; salts and hashes are deleted the next day.
  Browsers with Do Not Track or Global Privacy Control send nothing. The counts are in a D1 database in the EU jurisdiction.
