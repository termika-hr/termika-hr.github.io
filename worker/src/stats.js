// Termika visit counter: POST /hit from the app (js/app.js, countView) and the page GET /stats?k=<STATS_KEY>.
//
// Pseudonymous, not anonymous. No cookies, nothing stored on the visitor's device by the counter, and no IP
// address is stored. But the worker sees the address: to count a device once a day, it hashes IP address +
// browser with a secret random number of the day (the salt) and keeps 16 hex digits of the hash. While the
// day lasts, whoever runs the worker could test whether a known address is among them. The salt expires
// 1–2 hours after the day ends (Croatian time) and the hashes are deleted within the hour. D1 can still
// restore deleted hashes for 7 days (Time Travel, free plan), but without the salt they say nothing.
// A phone that changes network counts again. Known bots and browsers that ask not to be tracked (checked
// in the app) aren't counted. The Origin check stops other websites, not a script that fakes the header.
// Data: D1 database "termika-stats" (EU jurisdiction, tables in ../schema.sql); the salts are in KV.

import { SITES } from '../../js/sites.js';

const APP_ORIGIN = 'https://termika-hr.github.io';
const VIEWS = ['list', 'map', 'site', 'point'];
const MAX_VIEWS_A_DAY = 300; // from one visitor; more (a reload loop, someone inflating the counts) isn't counted
const BOT = /bot|crawl|spider|slurp|headless|lighthouse|pagespeed|preview|monitor|curl|wget|python|httpclient|okhttp|java\//i;
// Launch names for the stats page; a launch added to the app after the last worker deploy shows its id.
const SITE_NAME = Object.fromEntries(SITES.map((s) => [s.id, s.name]));

const hex = (buf) => [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');
// Days are Croatian calendar days (YYYY-MM-DD).
const zagrebDay = (ms) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Zagreb' }).format(new Date(ms));
const addDays = (day, k) => new Date(Date.parse(day + 'T00:00:00Z') + k * 864e5).toISOString().slice(0, 10);

// The salt of a day is in KV and expires by itself. It isn't in D1, because what is deleted there can be
// restored. The cron makes it a day ahead: a new KV key can take a minute or more to show up everywhere.
const saltKey = (day) => `salt:${day}`;
const saltExpiry = (day) => Date.parse(addDays(day, 1) + 'T00:00:00Z') / 1000; // 1–2 h after the day ends in Croatia
export async function keepSalts(env, when) {
  const today = zagrebDay(when);
  for (const day of [today, addDays(today, 1)]) {
    if (await env.OBS.get(saltKey(day))) continue;
    await env.OBS.put(saltKey(day), hex(crypto.getRandomValues(new Uint8Array(16))), { expiration: saltExpiry(day) });
  }
}
let saltMemo = null; // { day, salt }: a day's salt doesn't change, so each worker instance reads it once
async function daySalt(env, day) {
  if (saltMemo && saltMemo.day === day) return saltMemo.salt;
  const salt = await env.OBS.get(saltKey(day));
  if (salt) saltMemo = { day, salt };
  return salt;
}

// One page view as countView() sends it: { v: view, s: launch id, l: language, m: 'app' | 'web', r: referrer host }.
export async function recordHit(request, env, text) {
  const db = env.STATS, ua = request.headers.get('user-agent') || '';
  if (!db || !ua || BOT.test(ua) || request.headers.get('origin') !== APP_ORIGIN || text.length > 400) return;
  let b;
  try { b = JSON.parse(text); } catch (e) { return; }
  if (!b || !VIEWS.includes(b.v)) return;
  const view = b.v;
  const site = view === 'site' && typeof b.s === 'string' && /^[a-z0-9-]{1,40}$/.test(b.s) ? b.s : '';
  const lang = b.l === 'en' ? 'en' : 'hr';
  const mode = b.m === 'app' ? 'app' : 'web';
  const device = /Mobi|Android|iPhone|iPad|iPod/i.test(ua) ? 'mobile' : 'desktop';
  let ref = typeof b.r === 'string' && /^[a-z0-9.-]{1,80}$/i.test(b.r) ? b.r.toLowerCase().replace(/^www\./, '') : '';
  if (ref === new URL(APP_ORIGIN).hostname) ref = '';
  const cc = String(request.cf?.country || '');
  const country = /^[A-Z]{2}$/.test(cc) && cc !== 'XX' && cc !== 'T1' ? cc : '';
  const day = zagrebDay(Date.now());
  const ip = request.headers.get('cf-connecting-ip') || '';
  const salt = await daySalt(env, day);
  if (!salt) return; // no salt yet (only right after a first deploy): not counted rather than hashed without one
  const h = hex(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(`${salt}|${ip}|${ua}`))).slice(0, 16);
  const n = await db.prepare('INSERT INTO visitors (day, h, n) VALUES (?, ?, 1) ON CONFLICT (day, h) DO UPDATE SET n = n + 1 RETURNING n')
    .bind(day, h).first('n');
  if (!(n <= MAX_VIEWS_A_DAY)) return;
  const writes = [db.prepare('INSERT INTO views (day, view, site, lang, mode, device, n) VALUES (?, ?, ?, ?, ?, ?, 1) '
    + 'ON CONFLICT (day, view, site, lang, mode, device) DO UPDATE SET n = n + 1').bind(day, view, site, lang, mode, device)];
  if (n === 1) {
    writes.push(db.prepare('INSERT INTO visits (day, country, ref, mode, device, lang, n) VALUES (?, ?, ?, ?, ?, ?, 1) '
      + 'ON CONFLICT (day, country, ref, mode, device, lang) DO UPDATE SET n = n + 1').bind(day, country, ref, mode, device, lang));
  }
  await db.batch(writes);
}

// Once an hour from the cron: the visitor hashes of past days go, only the daily counts stay.
export async function pruneStats(env, when) {
  if (!env.STATS || new Date(when).getUTCMinutes() >= 10) return;
  const today = zagrebDay(when);
  await env.STATS.prepare('DELETE FROM visitors WHERE day < ?').bind(today).run();
}

// ---------- the stats page ----------
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const fmt = (n) => new Intl.NumberFormat('hr-HR').format(n);
const pct = (n, all) => (all ? `${Math.round((n / all) * 100)} %` : '');
// Croatian plural: 1 posjetitelj, 2–4 / 5+ posjetitelja.
const plural = (n, one, other) => (n % 10 === 1 && n % 100 !== 11 ? one : other);
const weekday = new Intl.DateTimeFormat('hr-HR', { weekday: 'short', timeZone: 'UTC' });
const dayLabel = (day) => { const d = new Date(day + 'T12:00:00Z'); return `${weekday.format(d)} ${d.getUTCDate()}. ${d.getUTCMonth() + 1}.`; };
const regionName = (() => {
  try { const dn = new Intl.DisplayNames(['hr'], { type: 'region' }); return (c) => (c ? dn.of(c) : 'nepoznato'); } catch (e) { return (c) => c || 'nepoznato'; }
})();
const LABEL = {
  view: { list: 'Popis startova', map: 'Karta', site: 'Stranica starta', point: 'Točka s karte' },
  mode: { app: 'Instalirana aplikacija', web: 'U pregledniku' },
  device: { mobile: 'Mobitel ili tablet', desktop: 'Računalo' },
  lang: { hr: 'Hrvatski', en: 'Engleski' },
};
const siteLabel = (id) => (id === 'custom' ? 'Vlastita mjesta pilota' : SITE_NAME[id] || id);
const refLabel = (r) => r || 'Izravno (poveznica iz poruke, oznaka, aplikacija)';

async function keyOk(given, want) {
  const enc = new TextEncoder();
  const [a, b] = await Promise.all([given, want].map((s) => crypto.subtle.digest('SHA-256', enc.encode(s))));
  return crypto.subtle.timingSafeEqual(a, b);
}

// A round, even top for the y axis (2, 4, 6, 8, 10, 20, 40 ...), so the middle line is a whole number too.
function niceMax(v) {
  for (let p = 1; ; p *= 10) for (const m of [2, 4, 6, 8, 10]) if (m * p >= v) return m * p;
}

const PAGE_HEADERS = {
  'content-type': 'text/html; charset=utf-8',
  'cache-control': 'no-store',
  'content-security-policy': "default-src 'none'; style-src 'unsafe-inline'; img-src data:; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
  'referrer-policy': 'no-referrer',
  'x-robots-tag': 'noindex, nofollow',
  'x-content-type-options': 'nosniff',
};

export async function statsPage(request, env, url) {
  const key = url.searchParams.get('k') || '';
  if (!env.STATS || !env.STATS_KEY || !(await keyOk(key, env.STATS_KEY))) {
    return new Response('Termika stations: /obs.json\n', { status: 404, headers: { 'content-type': 'text/plain; charset=utf-8' } });
  }
  const span = [7, 30, 90].includes(+url.searchParams.get('d')) ? +url.searchParams.get('d') : 30;
  const today = zagrebDay(Date.now());
  const N = Math.max(span, 30);
  const from = addDays(today, -(N - 1)), rangeFrom = addDays(today, -(span - 1));
  const all = (sql, at) => env.STATS.prepare(sql).bind(at);
  const res = await env.STATS.batch([
    all('SELECT day AS k, SUM(n) AS n FROM visits WHERE day >= ? GROUP BY day', from),
    all('SELECT day AS k, SUM(n) AS n FROM views WHERE day >= ? GROUP BY day', from),
    all('SELECT view AS k, SUM(n) AS n FROM views WHERE day >= ? GROUP BY view ORDER BY n DESC', rangeFrom),
    all("SELECT site AS k, SUM(n) AS n FROM views WHERE day >= ? AND view = 'site' AND site != '' GROUP BY site ORDER BY n DESC LIMIT 12", rangeFrom),
    all('SELECT ref AS k, SUM(n) AS n FROM visits WHERE day >= ? GROUP BY ref ORDER BY n DESC LIMIT 8', rangeFrom),
    all('SELECT country AS k, SUM(n) AS n FROM visits WHERE day >= ? GROUP BY country ORDER BY n DESC LIMIT 8', rangeFrom),
    all('SELECT mode AS k, SUM(n) AS n FROM visits WHERE day >= ? GROUP BY mode ORDER BY n DESC', rangeFrom),
    all('SELECT device AS k, SUM(n) AS n FROM visits WHERE day >= ? GROUP BY device ORDER BY n DESC', rangeFrom),
    all('SELECT lang AS k, SUM(n) AS n FROM visits WHERE day >= ? GROUP BY lang ORDER BY n DESC', rangeFrom),
  ]);
  const [visByDay, viewsByDay, byView, bySite, byRef, byCountry, byMode, byDevice, byLang] = res.map((r) => r.results || []);
  const vis = Object.fromEntries(visByDay.map((r) => [r.k, r.n])), vws = Object.fromEntries(viewsByDay.map((r) => [r.k, r.n]));
  const sum = (map, days) => days.reduce((a, d) => a + (map[d] || 0), 0);
  const lastDays = (k) => Array.from({ length: k }, (_, i) => addDays(today, -i));

  // Headline figures: fixed periods, above the range picker.
  const tile = (label, n, unitOne, unitOther, views) => `<div class="tile"><p class="t-label">${label}</p><p class="t-value">${fmt(n)}</p><p class="t-sub">${plural(n, unitOne, unitOther)}<br>${fmt(views)} ${plural(views, 'pregled', 'pregleda')}</p></div>`;
  const yday = addDays(today, -1);
  const kpis = [
    tile('Danas', vis[today] || 0, 'posjetitelj', 'posjetitelja', vws[today] || 0),
    tile('Jučer', vis[yday] || 0, 'posjetitelj', 'posjetitelja', vws[yday] || 0),
    tile('Zadnjih 7 dana', sum(vis, lastDays(7)), 'posjet', 'posjeta', sum(vws, lastDays(7))),
    tile('Zadnjih 30 dana', sum(vis, lastDays(30)), 'posjet', 'posjeta', sum(vws, lastDays(30))),
  ].join('');

  // Visitors per day: one series, so one hue and no legend; tooltip on hover and focus; table below.
  const days = Array.from({ length: span }, (_, i) => addDays(rangeFrom, i));
  const vals = days.map((d) => vis[d] || 0);
  const top = niceMax(Math.max(...vals));
  const peak = vals.indexOf(Math.max(...vals));
  const every = span === 7 ? 1 : span === 30 ? 7 : 15;
  const cols = days.map((d, i) => {
    const v = vals[i], pv = vws[d] || 0;
    const edge = i < span * 0.2 ? ' tip-l' : i > span * 0.8 ? ' tip-r' : '';
    const label = `${dayLabel(d)}: ${fmt(v)} ${plural(v, 'posjetitelj', 'posjetitelja')}, ${fmt(pv)} ${plural(pv, 'pregled', 'pregleda')}`;
    return `<div class="col${edge}" tabindex="0" aria-label="${esc(label)}">`
      + (v ? `<span class="bar" style="height:${((v / top) * 100).toFixed(2)}%">${i === peak ? `<span class="peak">${fmt(v)}</span>` : ''}</span>` : '')
      + `<span class="tip" role="tooltip"><b>${fmt(v)}</b> ${plural(v, 'posjetitelj', 'posjetitelja')}<br>${fmt(pv)} ${plural(pv, 'pregled', 'pregleda')}<br><span class="dim">${esc(dayLabel(d))}${d === today ? ' (danas)' : ''}</span></span></div>`;
  }).join('');
  // Short labels so they fit on a phone: weekday over date for a week, the date alone for longer spans.
  const xText = (d) => {
    const t = new Date(d + 'T12:00:00Z');
    if (span === 7) return `${weekday.format(t)}<br>${t.getUTCDate()}.`;
    return d === today ? 'danas' : `${t.getUTCDate()}. ${t.getUTCMonth() + 1}.`;
  };
  const xlabels = days.map((d, i) => ((span - 1 - i) % every === 0
    ? `<span style="grid-column:${i + 1}" class="${span === 7 ? '' : i < span * 0.15 ? 'xl-l' : i > span * 0.85 ? 'xl-r' : ''}">${xText(d)}</span>` : '')).join('');
  const ticks = [top, top / 2, 0].map((v) => `<span style="bottom:${(v / top) * 100}%">${fmt(Math.round(v * 10) / 10)}</span>`).join('');
  const rows = [...days].reverse().map((d) => `<tr><td>${esc(dayLabel(d))}</td><td class="num">${fmt(vis[d] || 0)}</td><td class="num">${fmt(vws[d] || 0)}</td></tr>`).join('');
  const chart = vals.some(Boolean)
    ? `<div class="chart" style="--n:${span}"><div class="yaxis" aria-hidden="true">${ticks}</div><div class="plot"><div class="cols">${cols}</div></div><div class="xaxis" aria-hidden="true">${xlabels}</div></div>`
    : '<p class="empty">U ovom razdoblju još nema posjeta.</p>';

  // Breakdowns: a name, a bar and a figure per row, largest first.
  const list = (title, items, label, shares = true) => {
    const total = items.reduce((a, r) => a + r.n, 0), max = Math.max(1, ...items.map((r) => r.n));
    const body = items.length
      ? `<ol class="rank">${items.map((r) => `<li><span class="r-name">${esc(label(r.k))}</span><span class="r-track"><span class="r-fill" style="width:${((r.n / max) * 100).toFixed(1)}%"></span></span><span class="r-num">${fmt(r.n)}${shares ? `<small>${pct(r.n, total)}</small>` : ''}</span></li>`).join('')}</ol>`
      : '<p class="empty">Još nema podataka.</p>';
    return `<section class="card"><h2>${title}</h2>${body}</section>`;
  };
  const lists = [
    list('Najgledaniji startovi <small>pregledi</small>', bySite, siteLabel, false),
    list('Što otvaraju <small>pregledi</small>', byView, (k) => LABEL.view[k] || k),
    list('Odakle dolaze <small>posjeti</small>', byRef, refLabel),
    list('Zemlje <small>posjeti</small>', byCountry, regionName),
    list('Kako otvaraju Termiku <small>posjeti</small>', byMode, (k) => LABEL.mode[k] || k),
    list('Uređaji <small>posjeti</small>', byDevice, (k) => LABEL.device[k] || k),
    list('Jezik <small>posjeti</small>', byLang, (k) => LABEL.lang[k] || k),
  ].join('');

  const link = (d) => `<a href="/stats?k=${esc(encodeURIComponent(key))}&amp;d=${d}"${d === span ? ' aria-current="page"' : ''}>${d} dana</a>`;
  const updated = new Intl.DateTimeFormat('hr-HR', { timeZone: 'Europe/Zagreb', day: 'numeric', month: 'numeric', hour: '2-digit', minute: '2-digit' }).format(new Date());
  return new Response(`<!doctype html>
<html lang="hr">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex, nofollow">
<link rel="icon" href="data:,">
<title>Termika posjećenost</title>
<style>
:root {
  color-scheme: light;
  --page: #f9f9f9; --surface: #ffffff; --ink: #191919; --muted: #666666; --grid: #e7e7e7; --axis: #c2c2c2;
  --bar: #257de0; --bar-hi: #519ced; --track: #cce3fd; --ring: rgba(11, 11, 11, 0.10); --focus: #1757ac;
}
@media (prefers-color-scheme: dark) {
  :root {
    color-scheme: dark;
    --page: #0b0b0b; --surface: #191919; --ink: #efefef; --muted: #9c9c9c; --grid: #303030; --axis: #474747;
    --bar: #338ced; --bar-hi: #6aabf1; --track: #0e3d7e; --ring: rgba(255, 255, 255, 0.10); --focus: #84b9f3;
  }
}
* { box-sizing: border-box; }
body { margin: 0; background: var(--page); color: var(--ink); font: 15px/1.45 system-ui, -apple-system, "Segoe UI", sans-serif; }
main { max-width: 980px; margin: 0 auto; padding: 20px 16px 40px; }
h1 { font-size: 22px; margin: 0 0 4px; }
h2 { font-size: 15px; margin: 0 0 12px; }
h2 small { color: var(--muted); font-weight: 400; margin-left: 6px; }
.lead { color: var(--muted); margin: 0 0 18px; }
.kpis { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 12px; margin-bottom: 16px; }
.tile, .card { background: var(--surface); border: 1px solid var(--ring); border-radius: 12px; padding: 14px 16px; }
.t-label { margin: 0; color: var(--muted); font-size: 13px; }
.t-value { margin: 2px 0 0; font-size: 30px; font-weight: 600; line-height: 1.15; }
.t-sub { margin: 2px 0 0; color: var(--muted); font-size: 13px; }
.range { display: flex; gap: 6px; margin: 0 0 12px; flex-wrap: wrap; }
.range a { color: var(--ink); text-decoration: none; padding: 6px 12px; border-radius: 999px; border: 1px solid var(--ring); background: var(--surface); font-size: 14px; }
.range a[aria-current] { background: var(--ink); color: var(--surface); border-color: var(--ink); }
.chart { display: grid; grid-template-columns: auto 1fr; grid-template-rows: 200px auto; column-gap: 8px; margin-top: 8px; }
.yaxis { position: relative; grid-row: 1; width: 2.5em; color: var(--muted); font-size: 12px; font-variant-numeric: tabular-nums; }
.yaxis span { position: absolute; right: 0; transform: translateY(50%); }
.plot { position: relative; grid-row: 1; border-bottom: 1px solid var(--axis);
  background: linear-gradient(var(--grid), var(--grid)) 0 0 / 100% 1px no-repeat, linear-gradient(var(--grid), var(--grid)) 0 50% / 100% 1px no-repeat; }
.cols { position: absolute; inset: 0; display: grid; grid-template-columns: repeat(var(--n), minmax(0, 1fr)); gap: 2px; align-items: end; }
.col { position: relative; height: 100%; display: flex; align-items: flex-end; justify-content: center; outline: none; cursor: default; }
.bar { position: relative; display: block; width: 100%; max-width: 24px; min-height: 2px; background: var(--bar); border-radius: 4px 4px 0 0; }
.col:hover .bar, .col:focus-visible .bar { background: var(--bar-hi); }
.col:focus-visible { box-shadow: 0 0 0 2px var(--focus); border-radius: 4px; }
.peak { position: absolute; bottom: 100%; left: 50%; transform: translateX(-50%); padding-bottom: 2px; font-size: 12px; color: var(--ink); white-space: nowrap; }
.tip { display: none; position: absolute; top: 0; left: 50%; transform: translateX(-50%); z-index: 2; min-width: 9.5em;
  background: var(--surface); color: var(--ink); border: 1px solid var(--ring); border-radius: 8px; padding: 6px 9px; font-size: 13px; line-height: 1.35;
  box-shadow: 0 4px 14px rgba(0, 0, 0, 0.18); pointer-events: none; white-space: nowrap; }
.tip b { font-size: 15px; }
.col.tip-l .tip { left: 0; transform: none; }
.col.tip-r .tip { left: auto; right: 0; transform: none; }
.col:hover .tip, .col:focus-visible .tip { display: block; }
.xaxis { grid-column: 2; display: grid; grid-template-columns: repeat(var(--n), minmax(0, 1fr)); gap: 2px; padding-top: 6px; color: var(--muted); font-size: 12px; }
.xaxis span { white-space: nowrap; justify-self: center; text-align: center; line-height: 1.25; }
.xaxis .xl-l { justify-self: start; }
.xaxis .xl-r { justify-self: end; }
.dim { color: var(--muted); }
details { margin-top: 14px; }
summary { cursor: pointer; color: var(--muted); font-size: 14px; }
table { border-collapse: collapse; margin-top: 8px; font-size: 14px; }
th, td { text-align: left; padding: 4px 16px 4px 0; border-bottom: 1px solid var(--grid); }
td.num, th.num { text-align: right; font-variant-numeric: tabular-nums; }
.grid2 { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 12px; margin-top: 12px; }
.rank { list-style: none; margin: 0; padding: 0; display: grid; gap: 8px; }
.rank li { display: grid; grid-template-columns: minmax(0, 1.25fr) minmax(0, 1fr) 5.5em; gap: 10px; align-items: center; }
.r-name { overflow-wrap: anywhere; }
.r-track { height: 8px; border-radius: 999px; background: var(--track); overflow: hidden; }
.r-fill { display: block; height: 100%; border-radius: 999px; background: var(--bar); }
.r-num { text-align: right; font-variant-numeric: tabular-nums; white-space: nowrap; }
.r-num small { color: var(--muted); margin-left: 6px; font-size: 12px; }
.empty { color: var(--muted); margin: 0; }
.note { color: var(--muted); font-size: 13px; margin-top: 20px; }
@media (max-width: 720px) {
  .kpis { grid-template-columns: repeat(2, minmax(0, 1fr)); }
  .grid2 { grid-template-columns: minmax(0, 1fr); }
  .rank li { grid-template-columns: minmax(0, 1fr) 5.5em; }
  .r-track { grid-column: 1 / -1; grid-row: 2; }
}
</style>
</head>
<body>
<main>
<h1>Termika · posjećenost</h1>
<p class="lead">termika-hr.github.io · osvježeno ${esc(updated)} · dani po hrvatskom vremenu</p>
<div class="kpis">${kpis}</div>
<nav class="range" aria-label="Razdoblje">${[7, 30, 90].map(link).join('')}</nav>
<figure class="card" style="margin:0">
  <h2>Posjetitelji po danu <small>zadnjih ${span} dana</small></h2>
  ${chart}
  <details><summary>Tablica po danima</summary><table><thead><tr><th>Dan</th><th class="num">Posjetitelji</th><th class="num">Pregledi</th></tr></thead><tbody>${rows}</tbody></table></details>
</figure>
<div class="grid2">${lists}</div>
<p class="note">Kako se broji: posjetitelj je šifra izračunata iz IP adrese i vrste preglednika, s tajnim brojem koji se mijenja svaki dan. Brojevi su zato približni: mobitel koji prijeđe s Wi-Fija na mobilne podatke broji se dvaput, a dva ista mobitela na istoj mreži jednom. Posjet je jedan posjetitelj u jednom danu, pa se zbroj za više dana ne može svesti na broj ljudi. Pregled je svaka otvorena stranica: popis, karta, start ili točka. Ne broje se poznati roboti ni preglednici s uključenim „Ne prati” ili Global Privacy Control. Skripta može glumiti posjete, pa nagle skokove uzmi s rezervom. IP adrese se ne spremaju.</p>
</main>
</body>
</html>
`, { headers: PAGE_HEADERS });
}
