// Termika — user interface.
import { SITES, REGIONS } from './sites.js';
import * as M from './meteo.js';
import { STR, dirLabel, degLabel } from './i18n.js';
import { showMap, WIND_COLORS, AIR_COLORS } from './map.js';
import { fetchClubStations, CLUB_STATIONS } from './clubstations.js';

const $ = (s, el = document) => el.querySelector(s);
// Every value that comes from outside Termika goes through esc() before it is put into the page, so it
// can only ever show as text. Forecast numbers and times are also checked on arrival (parseLocation).
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
// Links built from data: only plain https addresses, never javascript: or the like.
const httpsUrl = (u, fallback) => (/^https:\/\/[^\s"'<>]+$/.test(String(u ?? '')) ? u : fallback);
// Forecasts are kept 2 hours: the models themselves update every 3–6 hours, and Open-Meteo's free tier
// allows a limited number of requests per day for each internet connection.
const TTL = 2 * 60 * 60 * 1000;
// Recently opened sites stay in memory, so going back and forth costs no new requests.
const recent = { dt: new Map(), ens: new Map(), gr: new Map(), ov: new Map() };
function remember(map, key, val) { map.delete(key); map.set(key, val); if (map.size > 8) map.delete(map.keys().next().value); }
const APP_URL = 'https://termika-hr.github.io/';

const store = {
  get(k, d) { try { const v = localStorage.getItem('termika:' + k); return v == null ? d : JSON.parse(v); } catch (e) { return d; } },
  set(k, v) { try { localStorage.setItem('termika:' + k, JSON.stringify(v)); return true; } catch (e) { return false; } },
};

const S = {
  lang: store.get('lang', 'hr'),
  units: store.get('units', 'kmh'),
  theme: store.get('theme', 'auto'),  // auto | light | dark
  profile: store.get('profile', 'student'),
  // Default main model: ALADIN 2.3 km (the model family DHMZ uses) for the first ~2.5 days, then
  // ECMWF 9 km to day 7. A model the pilot picked is remembered and wins.
  model: store.get('model', 'chmi_aladin_seamless'),
  custom: store.get('custom', []),
  favs: store.get('favs', []),
  limits: store.get('limits', null),
  ov: null, ovStatus: 'idle', ovError: null, // ovStatus: idle | loading | wait | limited | ok | error
  ovWait: null,    // model whose forecast waits for Open-Meteo's minute limit to open
  limit: null,     // Open-Meteo refused requests: { kind: minute | hour | day | busy, until: ms }
  dt: null, dtStatus: 'idle',
  al: null,        // ALADIN-SI extract (data/aladin-si.json)
  obs: null,       // live station data (data/obs.json)
  club: null,      // club stations on launches (flumen.club), read live
  ens: null,       // ECMWF ensemble for the open site
  kpiHelp: null,   // which summary figure's explanation is open on the site page
  tableAll: store.get('tableAll', false), // hourly table: all rows or only the main ones
  soundOpen: null, // sounding open or closed by the pilot (null: open on wide screens)
  gr: null,        // rain and evaporation around the open site, for the ground wetness
  dmodel: null,    // model shown on the site page; null = main model
  hour: null,
  bestDay: null,   // day picked in "where you can fly" and on the map, as a date; null = today
  mapDay: null, mapHour: 'day',
  mapOpts: { thermals: true, stations: true, base: 'topo', wind: false, windLevel: '850', airspace: false, ...store.get('mapOpts', {}) },
  wind: null,      // wind grid for the map's streamlines
  airspace: null,  // openAIP airspace (data/airspace.json), 'none' when not published yet
  points: {},      // "lat,lon" -> ground height in m, or 'loading' / 'error'
  shareCtx: null,
};
if (!M.MODELS[S.model] || M.MODELS[S.model].local) S.model = 'chmi_aladin_seamless';
if (!M.PROFILES[S.profile]) S.profile = 'student';
if (S.limits) M.PROFILES.custom = { ...M.PROFILES.custom, ...S.limits };

const t = () => STR[S.lang];
const locale = () => (S.lang === 'hr' ? 'hr-HR' : 'en-GB');
const prof = () => M.PROFILES[S.profile];

function allSites() {
  return [...SITES, ...S.custom.map((c) => ({ ...c, region: 'custom', custom: true }))];
}
const findSite = (id) => allSites().find((s) => s.id === id);

// ---------- formatting ----------
const unitLabel = () => ({ kmh: 'km/h', ms: 'm/s', kt: 'kt' }[S.units]);
function wNum(kmh) {
  if (kmh == null) return '–';
  if (S.units === 'ms') { const v = kmh / 3.6; return v < 10 ? dec1(v) : Math.round(v); }
  if (S.units === 'kt') return Math.round(kmh / 1.852);
  return Math.round(kmh);
}
const F = {
  w: (kmh) => `${wNum(kmh)} ${unitLabel()}`,
  mm: (v) => (v < 1 ? v.toFixed(1) : Math.round(v)),
};
const dec1 = (v) => (S.lang === 'hr' ? v.toFixed(1).replace('.', ',') : v.toFixed(1));
// Wind is stored in km/h everywhere; these convert to and from the unit the pilot picked.
const PER_KMH = { kmh: 1, ms: 1 / 3.6, kt: 1 / 1.852 };
const toUnit = (kmh) => kmh * PER_KMH[S.units];
const fromUnit = (v) => v / PER_KMH[S.units];
// Inline km/h · m/s · kt switch; it changes the same setting as the one in Settings.
function unitSeg() {
  return `<div class="seg seg-sm" role="group" aria-label="${t().units}">${[['kmh', 'km/h'], ['ms', 'm/s'], ['kt', 'kt']].map(([v, l]) => `<button type="button" data-set="units" data-val="${v}" aria-pressed="${S.units === v}">${l}</button>`).join('')}</div>`;
}
const m50 = (v) => Math.round(v / 50) * 50;
const pad2 = (n) => String(n).padStart(2, '0');
function dayParts(date) {
  const d = new Date(date + 'T12:00:00');
  return {
    wd: new Intl.DateTimeFormat(locale(), { weekday: 'short' }).format(d).replace('.', ''),
    dd: d.getDate() + '.',
    full: new Intl.DateTimeFormat(locale(), { weekday: 'long', day: 'numeric', month: 'numeric' }).format(d),
    weekend: d.getDay() === 0 || d.getDay() === 6,
  };
}
// Days are always found by their date, never by their place in the list: a forecast saved yesterday (no
// signal this morning) starts with yesterday, and a link to "day 3" would mean another day tomorrow.
const DAY_RE = /^\d{4}-\d\d-\d\d$/;
function isoDay(plus = 0) {
  const d = new Date();
  d.setHours(12, 0, 0, 0); d.setDate(d.getDate() + plus);
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
}
// The days of a forecast from today on. One that has ended altogether is shown as it is.
function fromToday(days) {
  const now = isoDay(), left = (days || []).filter((d) => d.date >= now);
  return left.length ? left : days || [];
}
const dayIndex = (days, date) => Math.max(0, days.findIndex((d) => d.date === date));
// "Today", "Tomorrow" (only where asked for) or the short weekday.
function dayName(date, tomorrow = false) {
  if (date === isoDay()) return t().today;
  return tomorrow && date === isoDay(1) ? t().tomorrow : dayParts(date).wd;
}
const ovDays = (id) => fromToday(S.ov?.days[id]);
function timeStr(ms) {
  const d = new Date(ms), now = new Date();
  const hm = d.toLocaleTimeString(locale(), { hour: '2-digit', minute: '2-digit' });
  return d.toDateString() === now.toDateString() ? hm : `${d.toLocaleDateString(locale(), { day: 'numeric', month: 'numeric' })} ${hm}`;
}
function windowText(w) { return w ? t().windowH(w.from, w.to) : ''; }
function stars(n) {
  if (!n) return '';
  return `<span class="stars" title="${t().rating}: ${t().ratingOf(n)}" aria-label="${t().rating}: ${t().ratingOf(n)}">${'★'.repeat(n)}<span class="off">${'★'.repeat(5 - n)}</span></span>`;
}
function distKm(a, b) {
  const r = Math.PI / 180, dLat = (b.lat - a.lat) * r, dLon = (b.lon - a.lon) * r;
  const x = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * r) * Math.cos(b.lat * r) * Math.sin(dLon / 2) ** 2;
  return 12742 * Math.asin(Math.sqrt(x));
}

// ---------- icons ----------
const IC = {
  logo: '<svg viewBox="0 0 512 512" aria-hidden="true"><rect width="512" height="512" rx="112" fill="#3B82C4"/><path d="M150 182a44 44 0 0 1 44-44 62 62 0 0 1 118 12 40 40 0 0 1 52 38 34 34 0 0 1-34 34H178a40 40 0 0 1-28-40z" fill="#FFFFFF"/><path d="M115.0 310.6 C156.2 195.3 355.8 195.3 397.0 310.6 L383.3 320.9 C345.4 229.7 166.6 229.7 128.7 320.9 Z" fill="#13202A"/><line x1="148.2" y1="261.8" x2="158.9" y2="282.3" stroke="#3B82C4" stroke-width="3.4"/><line x1="196.2" y1="234.1" x2="202.1" y2="260.4" stroke="#3B82C4" stroke-width="3.4"/><line x1="256.0" y1="224.1" x2="256.0" y2="252.5" stroke="#3B82C4" stroke-width="3.4"/><line x1="315.8" y1="234.1" x2="309.9" y2="260.4" stroke="#3B82C4" stroke-width="3.4"/><line x1="363.8" y1="261.8" x2="353.1" y2="282.3" stroke="#3B82C4" stroke-width="3.4"/><line x1="371.6" y1="300.8" x2="256.0" y2="379.4" stroke="#13202A" stroke-width="4.3" stroke-linecap="round"/><line x1="318.8" y1="263.4" x2="256.0" y2="379.4" stroke="#13202A" stroke-width="4.3" stroke-linecap="round"/><line x1="256.0" y1="252.5" x2="256.0" y2="379.4" stroke="#13202A" stroke-width="4.3" stroke-linecap="round"/><line x1="193.2" y1="263.4" x2="256.0" y2="379.4" stroke="#13202A" stroke-width="4.3" stroke-linecap="round"/><line x1="140.4" y1="300.8" x2="256.0" y2="379.4" stroke="#13202A" stroke-width="4.3" stroke-linecap="round"/><circle cx="256.0" cy="374.2" r="9.5" fill="#F08A4E"/><rect x="244.0" y="382.8" width="24.1" height="22.4" rx="6.9" fill="#F08A4E"/></svg>',
  refresh: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M20 12a8 8 0 1 1-2.34-5.66M20 4v5h-5" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  gear: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 15.5a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7z" fill="none" stroke="currentColor" stroke-width="2"/><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z" fill="none" stroke="currentColor" stroke-width="1.6"/></svg>',
  star: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3.5l2.6 5.3 5.9.9-4.3 4.1 1 5.8L12 16.9l-5.2 2.7 1-5.8-4.3-4.1 5.9-.9z" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"/></svg>',
  edit: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 20h4L19 9l-4-4L4 16v4zM14 6l4 4" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"/></svg>',
  close: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>',
  share: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3v12M8 7l4-4 4 4M5 11v8a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-8" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  nav: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3.5 11.2 20.5 3.5l-7.7 17-2-7.3z" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round"/></svg>',
  pin: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 21s-6.5-6.2-6.5-11a6.5 6.5 0 0 1 13 0c0 4.8-6.5 11-6.5 11z" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round"/><circle cx="12" cy="10" r="2.3" fill="currentColor"/></svg>',
  plus: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 5v14M5 12h14" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>',
};
const IC_SHARE_INLINE = IC.share.replace('<svg ', '<svg class="inline-ic" ');
// Arrow points where the wind blows to.
function arrow(wd) {
  if (wd == null) return '';
  return `<svg viewBox="-8 -8 16 16" aria-hidden="true" style="transform:rotate(${Math.round(wd + 180)}deg)"><path d="M0-7L5 5 0 2.4-5 5z"/></svg>`;
}
// Launch rose: shaded wedges show the wind directions the launch takes.
// With club sectors (warn given) each direction is a 22.5° sector, marginal ones in yellow;
// otherwise each listed direction is drawn 45° wide, as wide as it counts as good.
function rose(dirs, cls = '', labels = false, warn = null) {
  const r = 10, half = warn ? 11.25 : 22.5;
  const pt = (deg) => [r * Math.sin((deg * Math.PI) / 180), -r * Math.cos((deg * Math.PI) / 180)];
  const wedge = (d, fill) => {
    const deg = M.DIR_DEG[d];
    if (deg == null) return '';
    const [x1, y1] = pt(deg - half), [x2, y2] = pt(deg + half);
    return `<path d="M0 0L${x1.toFixed(2)} ${y1.toFixed(2)}A${r} ${r} 0 0 1 ${x2.toFixed(2)} ${y2.toFixed(2)}Z" fill="${fill}"/>`;
  };
  const wedges = (warn || []).map((d) => wedge(d, 'var(--maybe)')).join('') + (dirs || []).map((d) => wedge(d, 'var(--accent)')).join('');
  const lab = labels
    ? ['N', 'E', 'S', 'W'].map((d) => { const [x, y] = pt(M.DIR_DEG[d]).map((v) => v * 1.32); return `<text x="${x.toFixed(1)}" y="${(y + 1.6).toFixed(1)}" text-anchor="middle" font-size="4.4" font-weight="600" fill="var(--muted)" font-family="var(--f-display)">${dirLabel(d, S.lang)}</text>`; }).join('')
    : '';
  const vb = labels ? '-15.5 -15.5 31 31' : '-11 -11 22 22';
  return `<svg class="${cls}" viewBox="${vb}" aria-hidden="true"><circle r="${r}" fill="var(--surface-2)" stroke="var(--line)"/>${wedges}<circle r="${r}" fill="none" stroke="var(--muted)" stroke-width="0.8"/><path d="M0 -${r}V-${r - 3}" stroke="var(--ink)" stroke-width="1.2"/><circle r="1.3" fill="var(--ink)"/>${lab}</svg>`;
}
const tr = (v) => (v == null ? '' : typeof v === 'string' ? v : v[S.lang] || v.hr);
// "DWD · 2–7 km" plus the range when a model stops before day 7.
function modelLong(k) {
  const m = M.MODELS[k];
  const dec = (x) => (S.lang === 'hr' ? x.replace('.', ',') : x);
  if (m.fine) return `${m.org} · ${t().seamless(dec(m.res), m.fine, dec(m.then))}`;
  return `${m.org} · ${dec(m.res)}${m.days < 7 ? ` · ${m.days} ${t().days}` : ''}`;
}
const dirsText = (dirs) => (dirs || []).map((d) => esc(dirLabel(d, S.lang))).join(', ');

// ---------- routing ----------
// #view=map · #site=<id>&day=<date> · #point=<lat>,<lon>&day=<date> · empty = list
// `day` is a date, null when the link names none. Links shared before 2026-12 hold a number of days from today.
function route() {
  const p = new URLSearchParams(location.hash.slice(1));
  const d = p.get('day') || '';
  const day = DAY_RE.test(d) && Number.isFinite(Date.parse(d + 'T12:00:00')) ? d : /^[0-6]$/.test(d) ? isoDay(+d) : null;
  if (p.get('view') === 'map') return { view: 'map', day, focus: p.get('focus') };
  const pt = (p.get('point') || '').split(',').map(Number);
  if (pt.length === 2 && pt.every(Number.isFinite) && Math.abs(pt[0]) <= 90 && Math.abs(pt[1]) <= 180) {
    return { view: 'site', day, point: { lat: pt[0], lon: pt[1], key: `${pt[0].toFixed(4)},${pt[1].toFixed(4)}` } };
  }
  if (p.get('site')) return { view: 'site', day, site: p.get('site') };
  return { view: 'list', day };
}
function currentSite(r = route()) {
  if (r.point) {
    const elev = S.points[r.point.key];
    if (typeof elev !== 'number') return null;
    return { id: 'pt:' + r.point.key, name: t().pointName(r.point.lat.toFixed(3), r.point.lon.toFixed(3)), lat: r.point.lat, lon: r.point.lon, elev, dirs: [], point: true };
  }
  return r.site ? findSite(r.site) : null;
}
function hrefFor(site, day = null) {
  return `${site.point ? `#point=${site.lat.toFixed(4)},${site.lon.toFixed(4)}` : `#site=${encodeURIComponent(site.id)}`}${day ? `&day=${day}` : ''}`;
}

// ---------- data ----------
function siteKey(s) { return [s.id, s.lat, s.lon, s.elev, (s.dirs || []).join('')].join(':'); }

// The forecast for all sites with the main model. Every model loaded stays in memory, about 4 MB
// each (the last one also on the phone), so switching back to it costs nothing.
const OV_KEEP = M.OM_MODELS().length;
// GitHub prepares the forecast of all built-in sites for every model when it has a new run
// (tools/overview.py), so the list and the map cost no Open-Meteo requests: only the pilot's own
// sites (or a site moved since) are asked for. A run stays the newest for 6 hours and more, so the
// file counts by the moment GitHub last checked it (every ~2 hours): when that is over 5 hours ago,
// the preparation has stopped and the app asks Open-Meteo itself. One model for all sites then weighs
// 184 to 308 requests from the pilot's own connection, which may send 600 a minute, 5,000 an hour and
// 10,000 a day (M.rateLimit).
const PREP_MAX_AGE = 5 * 3600e3, PREP_CHECK = 30 * 60e3;
const prepFresh = (doc) => Date.now() - Date.parse(doc.checked || doc.generated) < PREP_MAX_AGE;
const fkey = (s) => `${s.lat.toFixed(4)},${s.lon.toFixed(4)},${Math.round(s.elev)}`;
async function preparedOverview(sites, model) {
  let doc;
  try {
    const r = await fetch(`data/ov/${model}.json`, { cache: 'no-cache' });
    if (!r.ok) return null;
    doc = await r.json();
  } catch (e) { return null; }
  if (!prepFresh(doc)) return null;
  const byKey = new Map(doc.keys.map((k, i) => [k, doc.raw[i]]));
  const raw = sites.map((s) => byKey.get(fkey(s)) || null);
  const missing = sites.filter((s, i) => !raw[i]);
  let limit = null;
  if (missing.length) {
    try {
      const extra = await M.fetchForecast(missing, [model]);
      let j = 0; raw.forEach((x, i) => { if (!x) raw[i] = extra[j++]; });
    } catch (e) { limit = e.limit || null; } // those sites stay empty; the rest is shown
  }
  return { t: Date.parse(doc.generated), raw, limit, asked: missing.length > 0 };
}

// ---------- Open-Meteo's limits ----------
// When Open-Meteo refuses for the minute (or for too many requests at once), the app waits until
// the window opens and then loads by itself what was refused. For the hour and the day it only
// says until when. A refused request costs nothing (M.rateLimit).
const shortLimit = (L) => !!L && (L.kind === 'minute' || L.kind === 'busy');
const limitSecs = () => Math.max(1, Math.ceil((S.limit.until + 1500 - Date.now()) / 1000));
let limitTimer = null, limitTick = null;
function setLimit(L) {
  S.limit = L; S.limitHidden = false;
  clearTimeout(limitTimer);
  limitTimer = setTimeout(limitOver, Math.min(Math.max(1000, L.until + 1500 - Date.now()), 26 * 3600e3));
  if (shortLimit(L) && !limitTick) {
    limitTick = setInterval(() => {
      if (!shortLimit(S.limit)) { clearInterval(limitTick); limitTick = null; return; }
      const el = document.getElementById('limit-s');
      if (el) el.textContent = String(limitSecs());
    }, 1000);
  }
}
// The window is open again (its time has passed, or a request went through).
function limitOver() {
  clearTimeout(limitTimer); limitTimer = null;
  S.limit = null;
  const wait = S.ovWait;
  S.ovWait = null;
  if (S.ovStatus === 'wait' || S.ovStatus === 'limited') S.ovStatus = S.ov ? 'ok' : 'idle';
  if ((wait && wait === S.model) || !S.ov) loadOverview(!!wait);
  const r = route(), site = r.view === 'site' && currentSite(r);
  if (site) {
    if (S.dtStatus === 'error') loadDetail(site, true);
    loadEnsemble(site); loadGround(site); // only what is missing or old
  }
  render();
}

// Downloads of the forecast for all sites under way, so the same one is never asked for twice.
const ovLoading = new Set();
async function loadOverview(force = false) {
  // The model is read once. If the pilot picks another one while this one downloads, the answer
  // is kept in memory under its own model and never shown under the new name.
  const model = S.model;
  const sites = allSites();
  const key = model + '#' + sites.map(siteKey).join('|');
  const saved = store.get('ov', null);
  const cached = recent.ov.get(key) || (saved && saved.key === key && saved.model === model ? saved : null);
  if (cached) {
    if (!S.ov || S.ov.t !== cached.t || S.ov.model !== cached.model) applyOv(cached);
    if (!force && Date.now() - (cached.at ?? cached.t) < (cached.prep ? PREP_CHECK : TTL)) { S.ovStatus = 'ok'; S.ovWait = null; render(); return; }
  }
  if (ovLoading.has(key)) { S.ovStatus = 'loading'; render(); return; }
  ovLoading.add(key);
  S.ovStatus = 'loading'; render();
  try {
    const prep = await preparedOverview(sites, model);
    let raw;
    if (prep) raw = prep.raw;
    else if (shortLimit(S.limit) && S.limit.until > Date.now()) throw Object.assign(new Error('limit'), { status: 429, limit: S.limit }); // would be refused
    else raw = await M.fetchForecast(sites, [model]);
    const c = { key, t: prep ? prep.t : Date.now(), at: Date.now(), prep: !!prep, model, ids: sites.map((s) => s.id), raw };
    recent.ov.delete(key); recent.ov.set(key, c);
    if (recent.ov.size > OV_KEEP) recent.ov.delete(recent.ov.keys().next().value);
    if (model !== S.model) return; // another model was picked meanwhile
    store.set('ov', c);
    applyOv(c);
    S.ovStatus = 'ok'; S.ovError = null; S.ovWait = null;
    if (prep && prep.limit) { setLimit(prep.limit); if (shortLimit(prep.limit)) S.ovWait = model; } // own sites come later
    else if (!prep || prep.asked) { if (S.limit) limitOver(); }
  } catch (e) {
    if (model !== S.model) return;
    S.ovError = e.message || String(e);
    if (e.limit) setLimit(e.limit);
    if (shortLimit(e.limit)) {
      // Only the minute is full: the pilot's choice stays and loads by itself when it opens.
      S.ovWait = model; S.ovStatus = 'wait';
      render();
      return;
    }
    S.ovStatus = e.limit ? 'limited' : 'error'; S.ovWait = null;
    // The new model couldn't come: stay with the model whose forecast is on screen, so the
    // name next to "Model" and the data always match.
    if (S.ov && S.ov.model !== S.model) { S.model = S.ov.model; store.set('model', S.model); }
  } finally {
    ovLoading.delete(key);
  }
  render();
}
function applyOv(c) {
  const parsed = {};
  c.ids.forEach((id, i) => { if (c.raw[i]) parsed[id] = M.parseLocation(c.raw[i], c.model); });
  S.ov = { t: c.t, at: c.at ?? c.t, prep: !!c.prep, model: c.model, parsed, days: {} };
  analyzeOv();
}
function analyzeOv() {
  if (!S.ov) return;
  S.ov.days = {};
  for (const s of allSites()) {
    const p = S.ov.parsed[s.id];
    if (p) S.ov.days[s.id] = M.analyzeSite(p, s, S.profile);
  }
}

async function loadDetail(site, force = false) {
  const key = siteKey(site);
  if (!force && S.dt && S.dt.key === key && Date.now() - S.dt.t < TTL) return;
  const cached = recent.dt.get(key) || store.get('dt', null);
  if (cached && cached.key === key && (!S.dt || S.dt.t !== cached.t)) applyDt(cached, site);
  if (!force && cached && cached.key === key && Date.now() - cached.t < TTL) { S.dtStatus = 'ok'; render(); return; }
  if (S.dt && S.dt.key !== key) S.dt = null;
  S.dtStatus = 'loading'; render();
  try {
    const raw = await M.fetchForecast([site], M.OM_MODELS());
    const c = { key, t: Date.now(), raw: raw[0] };
    store.set('dt', c);
    remember(recent.dt, key, c);
    applyDt(c, site);
    S.dtStatus = 'ok';
    if (S.limit) limitOver();
  } catch (e) {
    S.dtStatus = 'error';
    if (e.limit) setLimit(e.limit);
  }
  render();
}
function applyDt(c, site) {
  const parsed = {};
  for (const m of M.OM_MODELS()) parsed[m] = M.parseLocation(c.raw, m);
  const al = S.al?.sites?.[site.id];
  if (al && !site.custom && !site.point) parsed.aladin_si = M.parseLocation(al, 'aladin_si');
  S.dt = { key: c.key, t: c.t, siteId: site.id, parsed, days: {} };
  analyzeDt(site);
}
function analyzeDt(site) {
  if (!S.dt || !site) return;
  for (const m of Object.keys(S.dt.parsed)) S.dt.days[m] = M.analyzeSite(S.dt.parsed[m], site, S.profile);
}
function siteDays(site) {
  if (S.dt && S.dt.siteId === site.id && S.dt.days[S.model]) return S.dt.days[S.model];
  return S.ov && S.ov.model === S.model ? S.ov.days[site.id] : null;
}

// ALADIN-SI comes from a file prepared by tools/aladin_si.py, not from Open-Meteo.
async function loadAladin() {
  try {
    const r = await fetch('data/aladin-si.json', { cache: 'no-cache' });
    if (!r.ok) throw new Error(r.status);
    S.al = await r.json();
  } catch (e) {
    S.al = null;
    return;
  }
  const s = currentSite();
  const loc = s && !s.custom && !s.point && S.al.sites?.[s.id];
  if (loc && S.dt && S.dt.siteId === s.id) {
    S.dt.parsed.aladin_si = M.parseLocation(loc, 'aladin_si');
    S.dt.days.aladin_si = M.analyzeSite(S.dt.parsed.aladin_si, s, S.profile);
    render();
  }
}

// Live stations come from a file refreshed every 30 minutes by tools/obs.py.
// ---------- airspace (openAIP, prepared by tools/airspace.py) ----------
async function loadAirspace() {
  if (S.airspace) return;
  S.airspace = 'loading';
  try {
    const r = await fetch('data/airspace.json', { cache: 'no-cache' });
    S.airspace = r.ok ? await r.json() : 'none';
  } catch (e) { S.airspace = 'none'; }
  render();
}
// Areas active only when booked (AMC) or announced (NOTAM) are drawn only on request.
let airView = null;
function airData() {
  if (!S.airspace) { loadAirspace(); return null; }
  if (!S.airspace.features) return null;
  const all = !!S.mapOpts.airAll, key = `${S.airspace.generated}|${all}`;
  if (!airView || airView.key !== key) {
    airView = { type: 'FeatureCollection', key, features: S.airspace.features.filter((f) => all || !f.properties.cond) };
  }
  return airView;
}
// Ray casting on the outer ring minus holes.
function inRing(ring, x, y) {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i], [xj, yj] = ring[j];
    if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}
function inPolygon(rings, x, y) { return inRing(rings[0], x, y) && !rings.slice(1).some((h) => inRing(h, x, y)); }
function airAt(lat, lon) {
  if (!S.airspace || !S.airspace.features) return [];
  return S.airspace.features.filter((f) => {
    const g = f.geometry;
    return g.type === 'Polygon' ? inPolygon(g.coordinates, lon, lat) : g.coordinates.some((p) => inPolygon(p, lon, lat));
  }).sort((a, b) => (a.properties.cond - b.properties.cond) || (a.properties.lowerM ?? 0) - (b.properties.lowerM ?? 0));
}
function limitText(label, m) {
  if (m == null || m <= 0) return esc(label);
  return `${esc(label)} (${/^FL/.test(label) ? '≈ ' : ''}${m50(m)} m${/AGL/.test(label) ? ` ${t().airAgl}` : ''})`;
}
function airRow(f) {
  const p = f.properties, c = AIR_COLORS[p.type] || '#64748b';
  const badge = (p.types || [p.type]).join('/');
  return `<li${p.cond ? ' class="cond"' : ''}><span class="air-badge" style="border-color:${c};color:${c}">${esc(badge)}${p.cls ? ' ' + esc(p.cls) : ''}</span><span><b>${esc(p.name)}</b><small>${limitText(p.lower, p.lowerM)} – ${limitText(p.upper, p.upperM)}</small>${p.cond ? `<small class="air-cond">${t().airCond}</small>` : ''}</span></li>`;
}
// compact (map popup): bookable areas are summed up in one line unless they are shown on the map.
function airList(lat, lon, compact) {
  if (!S.airspace || !S.airspace.features) return '';
  const all = airAt(lat, lon);
  if (!all.length) return `<span class="dim">${t().airNone}</span>`;
  const brief = compact && !S.mapOpts.airAll;
  const list = brief ? all.filter((f) => !f.properties.cond) : all;
  const cond = all.filter((f) => f.properties.cond);
  const more = brief && cond.length ? `<span class="dim air-more">${t().airMore(esc(cond.map((f) => f.properties.name.split(' / ')[0]).join(', ')))}</span>` : '';
  return `${compact ? `<span class="dim">${t().airHere}</span>` : ''}${list.length ? `<ul class="air-list">${list.map(airRow).join('')}</ul>` : ''}${more}`;
}
function airLegend() {
  const kinds = [['CTR', 'CTR / ATZ'], ['TMA', 'TMA'], ['R', 'R / P'], ['TMZ', 'TMZ / RMZ'], ...(S.mapOpts.airAll ? [['D', 'D'], ['TRA', 'TRA / TSA']] : [])];
  const state = S.airspace === 'none' ? `<span class="v-warn">${t().airMissing}</span>` : !S.airspace || S.airspace === 'loading' ? `<span>${t().loading}</span>` : '';
  return `<div class="legend"><span><b>${t().mapAir}</b></span>${kinds.map(([k, l]) => `<span><i class="air-sw" style="border-color:${AIR_COLORS[k]};background:${AIR_COLORS[k]}22"></i>${l}</span>`).join('')}${state}</div>
    <p class="hint">${t().airNote}</p>`;
}
function airspaceCard(site) {
  if (!S.airspace) { loadAirspace(); return ''; }
  if (!S.airspace.features) return '';
  return `<section class="card"><h2>${t().airAbove}</h2>${airList(site.lat, site.lon, false)}<p class="hint" style="margin:10px 0 0">${t().airNote}</p></section>`;
}

// Club stations on launches (flumen.club network), read live from the browser.
async function loadClub() {
  try {
    S.club = await fetchClubStations();
    S.clubAt = Date.now();
    render();
  } catch (e) { S.clubAt = Date.now(); /* try again later; keep what we have */ }
}

// Stations from the Cloudflare worker (worker/, refreshed every 10 minutes); the copy GitHub
// publishes with the site (data/obs.json) is the fallback.
const OBS_URL = 'https://termika-obs.termika.workers.dev/obs.json';
async function loadObs() {
  const json = async (url) => { const r = await fetch(url, { cache: 'no-cache' }); if (!r.ok) throw new Error(r.status); return r.json(); };
  let doc = null;
  try { doc = await json(OBS_URL); } catch (e) { /* use the fallback */ }
  // If the worker is missing or has stalled (older than 30 minutes), take the newer of the two.
  if (!doc || !doc.stations?.length || Date.now() - Date.parse(doc.generated) > 30 * 60e3) {
    try {
      const gh = await json('data/obs.json');
      if (!doc || !doc.stations?.length || Date.parse(gh.generated) > Date.parse(doc.generated)) doc = gh;
    } catch (e) { /* keep what we have */ }
  }
  if (!doc) return;
  S.obs = doc;
  S.obsAt = Date.now();
  render();
}

// ECMWF ensemble for the open site.
async function loadEnsemble(site, force = false) {
  const key = siteKey(site);
  if (!force && S.ens && S.ens.key === key && Date.now() - S.ens.t < 2 * TTL) return;
  const cached = recent.ens.get(key) || store.get('ens', null);
  if (!force && cached && cached.key === key && Date.now() - cached.t < 2 * TTL) { S.ens = cached; render(); return; }
  try {
    const raw = await M.fetchEnsemble(site);
    S.ens = { key, t: Date.now(), raw };
    store.set('ens', S.ens);
    remember(recent.ens, key, S.ens);
  } catch (e) {
    if (cached && cached.key === key) S.ens = cached;
  }
  render();
}
// Rain and drying around the open site (ICON, 5 past days) for the ground wetness.
async function loadGround(site, force = false) {
  const key = siteKey(site);
  if (!force && S.gr && S.gr.key === key && Date.now() - S.gr.t < 2 * TTL) return;
  const cached = recent.gr.get(key) || store.get('gr', null);
  if (!force && cached && cached.key === key && Date.now() - cached.t < 2 * TTL) { S.gr = cached; render(); return; }
  try {
    const raw = await M.fetchGround(site);
    S.gr = { key, t: Date.now(), raw };
    store.set('gr', S.gr);
    remember(recent.gr, key, S.gr);
  } catch (e) {
    if (cached && cached.key === key) S.gr = cached;
  }
  render();
}
let grMemo = null;
function groundFor(site, date) {
  if (!S.gr || S.gr.key !== siteKey(site)) return null;
  if (!grMemo || grMemo.t !== S.gr.t) grMemo = { t: S.gr.t, days: M.groundState(S.gr.raw) };
  return grMemo.days[date] || null;
}
function groundKpi(g) {
  const d = g.lastRainH == null ? null : Math.round(g.lastRainH / 24);
  const note = g.rain48 >= 0.5 ? t().groundRain(F.mm(g.rain48)) : d == null ? t().groundNone : d <= 1 ? t().groundYesterday : t().groundLast(d);
  const cls = g.state === 'wet' ? 'v-warn' : g.state === 'dry' ? 'v-ok' : '';
  return `<div><dt>${'%KT%'}</dt><dd class="${cls}">${t().groundState[g.state]}<small>${note}</small></dd></div>`;
}

let ensMemo = null;
function ensFor(site) {
  if (!S.ens || S.ens.key !== siteKey(site)) return null;
  const days = siteDays(site) || [];
  const k = [S.ens.t, S.profile, JSON.stringify(prof()), S.model, S.ov?.t, S.dt?.t].join('|');
  if (!ensMemo || ensMemo.k !== k) ensMemo = { k, ...M.ensembleProb(S.ens.raw, site, prof(), days.flatMap((d) => d.hours)) };
  return ensMemo;
}

// A point picked on the map needs its ground height before it can be forecast.
async function ensurePoint(pt) {
  if (S.points[pt.key] === 'loading') return;
  S.points[pt.key] = 'loading'; render();
  try {
    const r = await fetch(`https://api.open-meteo.com/v1/elevation?latitude=${pt.lat}&longitude=${pt.lon}`);
    const j = await r.json();
    S.points[pt.key] = Math.round(j.elevation[0]);
  } catch (e) {
    S.points[pt.key] = 'error';
  }
  const r = route();
  if (r.point && r.point.key === pt.key) onRoute();
}

// ---------- shared pieces ----------
function header(r) {
  const busy = S.ovStatus === 'loading' || S.dtStatus === 'loading';
  const tab = (href, label, on) => `<a href="${href}"${on ? ' aria-current="page"' : ''}>${label}</a>`;
  return `<header class="top">
    <a class="brand" href="#">${IC.logo}<span><b>Termika</b><small>${t().tagline}</small></span></a>
    <div class="top-actions">
      <div class="seg" role="group" aria-label="${t().lang}">
        <button type="button" data-lang="hr" aria-pressed="${S.lang === 'hr'}">HR</button><button type="button" data-lang="en" aria-pressed="${S.lang === 'en'}">EN</button>
      </div>
      <button type="button" class="icon-btn${busy ? ' spin' : ''}" data-act="refresh" aria-label="${t().refresh}" title="${t().refresh}">${IC.refresh}</button>
      <button type="button" class="icon-btn" data-act="settings" aria-label="${t().settings}" title="${t().settings}">${IC.gear}</button>
    </div>
  </header>
  <div class="subbar">
    <nav class="views" aria-label="${t().viewList} / ${t().viewMap}">${tab('#', t().viewList, r.view === 'list')}${tab(r.view === 'site' && currentSite(r) ? mapHrefFor(currentSite(r), r.day) : '#view=map', t().viewMap, r.view === 'map')}</nav>
    <div class="status">
      ${S.ov ? `<span>${t().updated} <b>${timeStr(S.ov.t)}</b></span>` : ''}
      <label class="status-pick"><span>${t().model}</span><span class="pick"><select name="model" aria-label="${t().modelPick}">${Object.entries(M.MODELS).filter(([, m]) => !m.local).map(([k, m]) => `<option value="${k}"${k === S.model ? ' selected' : ''}>${m.label}</option>`).join('')}</select></span></label>
      <span class="pick"><select name="level" aria-label="${t().levelPick}">${Object.keys(M.PROFILES).map((k) => `<option value="${k}"${k === S.profile ? ' selected' : ''}>${t().levels[k]}</option>`).join('')}</select></span>
      ${S.ovStatus === 'loading' ? `<span>${t().loading}</span>` : ''}
    </div>
  </div>
  ${S.limit ? limitBanner() : S.ovStatus === 'error' ? `<div class="banner ${S.ov ? '' : 'err'}" role="status">${S.ov ? t().stale(timeStr(S.ov.t)) : t().error(esc(S.ovError))}</div>` : ''}`;
}
// Which of Open-Meteo's limits refused requests, and what happens now: within the minute the
// refused model loads by itself (the seconds count down); for the hour and the day, until when.
function limitBanner() {
  const L = S.limit;
  if (S.limitHidden) return '';
  const label = (m) => M.MODELS[m]?.label || '';
  const shown = S.ov ? label(S.ov.model) : '';
  const text = shortLimit(L)
    ? t().limitWait(L.kind, S.ovWait && S.ovWait !== S.ov?.model ? label(S.ovWait) : '', shown, `<b id="limit-s">${limitSecs()}</b>`)
    : t().limitLong(L.kind, timeStr(L.until), shown, S.ov ? timeStr(S.ov.t) : '', !!S.ov?.prep && S.ovStatus !== 'limited');
  return `<div class="banner banner-row" role="status"><span>${text}</span><button type="button" class="btn small" data-act="limit-hide">${t().ok}</button></div>`;
}

function footer() {
  return `<footer class="foot"><p class="disc">${t().disclaimer}</p><p class="disc">${t().privacy}</p><p><button type="button" class="btn small" data-act="share">${t().share}</button></p><details class="sources"><summary>${t().sourcesTitle}</summary><p>${t().attribution}</p></details><details class="sources"><summary>${t().privacyTitle}</summary>${t().privacyText.map((x) => `<p>${x}</p>`).join('')}</details></footer>`;
}

// ---------- install + share ----------
let installEvt = null; // Chrome/Edge/Samsung: the deferred install prompt
const isStandalone = () => matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
const isIOS = () => /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
const isMobile = () => isIOS() || /Android/i.test(navigator.userAgent);

function installBanner() {
  if (isStandalone() || Date.now() < store.get('installHide', 0)) return '';
  let body;
  if (installEvt) body = `<p>${t().instText}</p><button type="button" class="btn primary" data-act="install">${t().instBtn}</button>`;
  else if (isMobile()) body = `<p>${t().instText}</p><button type="button" class="btn primary" data-act="install-how">${t().instHow}</button>`;
  else return '';
  return `<section class="install" aria-label="${t().instTitle}">${IC.logo}${body}<button type="button" class="btn small" data-act="install-hide">${t().instLater}</button></section>`;
}

// Which menu to describe: the browser decides how a page gets onto the home screen.
function browserKind() {
  const ua = navigator.userAgent;
  if (isIOS()) return 'ios';
  if (/SamsungBrowser/.test(ua)) return 'samsung';
  if (/Firefox/.test(ua)) return 'firefox';
  if (/EdgA|OPR|Opera|YaBrowser|MiuiBrowser/.test(ua)) return 'other';
  if (/Android/.test(ua)) return 'chrome';
  return 'other';
}
function openInstallHelp() {
  form = null;
  const kind = browserKind();
  const steps = kind === 'ios' ? t().instSteps.ios(IC_SHARE_INLINE) : t().instSteps[kind];
  const d = $('#dlg');
  d.innerHTML = `<div class="dlg">
    <div class="dlg-head"><h2 id="dlg-title">${t().instTitle}</h2><button type="button" class="icon-btn" data-act="close" aria-label="${t().close}">${IC.close}</button></div>
    <ol class="steps">${steps.map((s) => `<li>${s}</li>`).join('')}</ol>
    <p class="inst-result"><img src="icons/icon-192.png" alt="" width="56" height="56"><span>${t().instDone}</span></p>
    <p class="hint" style="margin:0">${t().instNote}</p>
    <p class="hint" style="margin:0">${t().instWhy}</p>
    <div class="btns"><button type="button" class="btn primary" data-act="close">${t().close}</button></div>
  </div>`;
  if (!d.open) d.showModal();
}

function shareHtml(msg = '', ok = true) {
  const c = S.shareCtx;
  return `<div class="dlg">
    <div class="dlg-head"><h2 id="dlg-title">${esc(c.title)}</h2><button type="button" class="icon-btn" data-act="close" aria-label="${t().close}">${IC.close}</button></div>
    <p class="hint" style="margin:0">${c.hint}</p>
    ${c.qr ? `<img class="share-qr" src="icons/qr.svg" alt="QR: ${APP_URL}" width="200" height="200">` : ''}
    <p class="share-url" id="share-url">${esc(c.url)}</p>
    <div class="btns">
      ${navigator.share ? `<button type="button" class="btn primary" data-act="share-send">${t().shareSend}</button>` : ''}
      <button type="button" class="btn" data-act="share-copy">${t().shareCopy}</button>
    </div>
    ${msg ? `<p class="${ok ? 'ok-msg' : 'err-msg'}" role="status">${msg}</p>` : ''}
    ${c.qr ? `<p class="hint" style="margin:0">${t().install}</p>` : ''}
  </div>`;
}
function openShare(ctx, msg, ok) {
  form = null;
  if (ctx) S.shareCtx = ctx;
  const d = $('#dlg');
  d.innerHTML = shareHtml(msg, ok);
  if (!d.open) d.showModal();
}

// ---------- directions to a launch ----------
// Opens the launch in a navigation app. Android's geo: link lets the phone offer every map app
// installed (Organic Maps, OsmAnd...); iPhones open Apple Maps from its link.
const deg = (v, pos, neg) => `${(S.lang === 'hr' ? Math.abs(v).toFixed(4).replace('.', ',') : Math.abs(v).toFixed(4))}° ${v >= 0 ? pos : neg}`;
function navHtml(s, msg = '', ok = true) {
  const lat = s.lat.toFixed(5), lon = s.lon.toFixed(5), q = encodeURIComponent(s.name);
  const app = (href, label, cls = 'btn') => `<a class="${cls}" href="${href}"${href.startsWith('geo:') ? '' : ' target="_blank" rel="noopener"'}>${label}</a>`;
  return `<div class="dlg">
    <div class="dlg-head"><h2 id="dlg-title">${esc(t().navTitle(s.name))}</h2><button type="button" class="icon-btn" data-act="close" aria-label="${t().close}">${IC.close}</button></div>
    <p class="nav-coords"><b class="num" id="nav-coords">${deg(s.lat, 'N', 'S')}, ${deg(s.lon, 'E', 'W')}</b>${s.elev ? ` <span class="dim">· ${Math.round(s.elev)} m</span>` : ''}</p>
    <div class="btns nav-apps">
      ${app(`https://www.google.com/maps/dir/?api=1&destination=${lat},${lon}`, 'Google Maps', 'btn primary')}
      ${app(`https://waze.com/ul?ll=${lat},${lon}&navigate=yes`, 'Waze')}
      ${app(`https://maps.apple.com/?daddr=${lat},${lon}&q=${q}`, 'Apple Maps')}
      ${/Android/i.test(navigator.userAgent) ? app(`geo:${lat},${lon}?q=${lat},${lon}(${q})`, t().navOther) : ''}
      <button type="button" class="btn" data-act="nav-copy">${t().navCopy}</button>
    </div>
    ${msg ? `<p class="${ok ? 'ok-msg' : 'err-msg'}" role="status">${msg}</p>` : ''}
    <p class="hint" style="margin:0">${t().navNote}</p>
  </div>`;
}
function openNav(s, msg, ok) {
  form = null;
  if (s) S.navSite = s;
  const d = $('#dlg');
  d.innerHTML = navHtml(S.navSite, msg, ok);
  if (!d.open) d.showModal();
}

// ---------- list view ----------
function bestBets() {
  if (!S.ov) return '';
  // Launches closed to individual flying aren't suggested to anyone and those for experienced pilots only
  // not to students (they stay in the list of all sites).
  const sites = allSites().filter((s) => !s.closed && !(s.pro && S.profile === 'student'));
  const first = fromToday(Object.values(S.ov.days)[0]);
  if (!first.length) return '';
  const di = dayIndex(first, S.bestDay), date = first[di].date;
  const goCount = (i) => sites.filter((s) => ovDays(s.id)[i]?.summary.state === 'go').length;
  const chips = first.map((d, i) => {
    const p = dayParts(d.date), n = goCount(i);
    return `<button type="button" class="chip${p.weekend ? ' wknd' : ''}" data-bestday="${d.date}" aria-pressed="${i === di}">${dayName(d.date, true)} <b>${p.dd}</b>${n ? `<i class="count" title="${esc(t().goCount(n))}" aria-label="${esc(t().goCount(n))}">${n}</i>` : ''}</button>`;
  }).join('');
  const rows = sites.map((s) => ({ s, sum: ovDays(s.id)[di]?.summary })).filter((x) => x.sum);
  // The six best first; the rest of the flyable sites on request, so none is silently left out.
  const allGo = rows.filter((x) => x.sum.state === 'go')
    .sort((a, b) => b.sum.rating - a.sum.rating || (b.sum.window?.n || 0) - (a.sum.window?.n || 0) || b.sum.topAgl - a.sum.topAgl);
  const go = S.bestAll ? allGo : allGo.slice(0, 6);
  const more = allGo.length > 6 ? `<button type="button" class="btn small best-more" data-act="best-all" aria-expanded="${!!S.bestAll}">${S.bestAll ? t().bestFewer : t().bestMore(allGo.length)}</button>` : '';
  const maybe = rows.filter((x) => x.sum.state === 'maybe');
  const items = go.map(({ s, sum }) => `<li><a href="${hrefFor(s, date)}"><span class="dot st-go"></span><b>${esc(s.name)}</b>${stars(sum.rating)}<span class="meta num">${windowText(sum.window)}${sum.topAgl >= 150 ? ` · ${t().thermalsTo(m50(sum.top))}` : ''}</span></a></li>`).join('');
  const caution = maybe.length ? `<p class="hint caution"><span class="dot st-maybe"></span> ${t().caution}: ${(S.bestAll ? maybe : maybe.slice(0, 8)).map(({ s }, i, arr) => `<span><a href="${hrefFor(s, date)}">${esc(s.name)}</a>${i < arr.length - 1 ? ',' : ''}</span>`).join(' ')}${!S.bestAll && maybe.length > 8 ? ` <button type="button" class="linkbtn" data-act="best-all">${t().bestMoreCaution(maybe.length - 8)}</button>` : ''}</p>` : '';
  return `<section class="best"><h2>${t().best}</h2><p class="hint">${t().bestHint}</p><div class="chips" role="group">${chips}</div>
    <div class="best-day">${items ? `<ol>${items}</ol>${more}` : `<p class="none">${t().noneGo}</p>`}${caution}</div></section>`;
}

// "experienced only" or "closed to individual flying", when it applies.
const siteTag = (s) => (s.closed ? t().closedTag : s.pro ? t().proOnly : '');

function matrix() {
  if (!S.ov) return S.ovStatus === 'loading' || S.ovStatus === 'wait' ? `<p class="boot">${t().loading}</p>` : '';
  const sites = allSites();
  const first = fromToday(Object.values(S.ov.days)[0]);
  const head = `<div class="mrow mhead" role="row"><div class="mname"></div>${first.map((d) => { const p = dayParts(d.date); return `<div class="mday${p.weekend ? ' wknd' : ''}" role="columnheader">${dayName(d.date)}<b>${p.dd}</b></div>`; }).join('')}</div>`;
  const row = (s) => {
    // No further than the heading: the pilot's own site, downloaded after midnight, can reach a day
    // beyond the launches prepared before it.
    const cells = ovDays(s.id).slice(0, first.length).map((d) => {
      const sum = d.summary;
      const tip = `${s.name} · ${dayParts(d.date).full}: ${t().state[sum.state]}${sum.window ? ' ' + windowText(sum.window) : ''}${sum.rating ? ' · ' + t().rating + ' ' + t().ratingOf(sum.rating) : ''}${sum.mainReason ? ' · ' + t().short[sum.mainReason] : ''}`;
      const main = sum.window ? `${sum.window.from}–${sum.window.to}` : sum.state === 'maybe' ? '!' : sum.state === 'no' ? '✕' : '';
      const sub = sum.state !== 'no' && sum.topAgl >= 150 ? `<i>${m50(sum.top)}</i>` : '';
      return `<a class="mcell st-${sum.state}" href="${hrefFor(s, d.date)}" title="${esc(tip)}" aria-label="${esc(tip)}">${main}${sub}</a>`;
    }).join('');
    return `<div class="mrow" role="row"><a class="mname" href="${hrefFor(s)}">${rose(s.dirs, '', false, s.dirsWarn)}<span><b>${esc(s.name)}</b><small>${Math.round(s.elev)} m · ${dirsText(s.dirs)}</small>${siteTag(s) ? `<small class="tag">${siteTag(s)}</small>` : ''}</span></a>${cells}</div>`;
  };
  const groups = [];
  const favs = sites.filter((s) => S.favs.includes(s.id));
  if (favs.length) groups.push(['fav', favs]);
  const school = sites.filter((s) => s.school && !S.favs.includes(s.id));
  if (school.length) groups.push(['school', school]);
  for (const r of [...REGIONS, 'custom']) {
    const list = sites.filter((s) => s.region === r && !s.school && !S.favs.includes(s.id));
    if (list.length) groups.push([r, list]);
  }
  const body = groups.map(([g, list]) => `<div class="mgroup">${t().regions[g]}</div>${list.map(row).join('')}`).join('');
  const legend = ['go', 'maybe', 'no'].map((k) => `<span><i class="dot st-${k}"></i>${t().state[k]}</span>`).join('');
  return `<section><h2 class="sec-title">${t().allSites}</h2>
    <div class="legend matrix-legend">${legend}<span class="num"><b>11–15</b> = ${t().legWindow}</span><span class="num"><b>1650</b> = ${t().legTop}</span><span><b>!</b> = ${t().legMaybe}</span></div>
    <div class="matrix" role="table">${head}${body}</div></section>`;
}

function help() {
  const p = M.PROFILES;
  const lim = Object.keys(p).map((k) => `<b>${t().levels[k]}:</b> ${t().levelLimits(p[k], F)}, ${S.lang === 'hr' ? 'udari najviše' : 'gusts at most'} ${F.w(p[k].spread)} ${S.lang === 'hr' ? 'jači od srednjeg vjetra' : 'above the mean wind'}.`).join(' ');
  return `<details class="help"><summary>${t().helpTitle}</summary>${t().help.map((x) => `<p>${x}</p>`).join('')}<p>${lim}</p></details>`;
}

function overview() {
  return installBanner() + bestBets() + matrix() + help();
}

// ---------- map view ----------
// kk7 thermal layer. All-year data: the seasonal layers are nearly empty over Croatia outside
// summer (few flights), so the time of day is the only filter used.
function kk7Layer(date, hour, sunrise) {
  if (hour === 'day') return 'thermals_all_all';
  const after = hour - (sunrise ? +sunrise.slice(11, 13) + +sunrise.slice(14, 16) / 60 : 7);
  return `thermals_all_${after < 5 ? '04' : after < 8 ? '07' : '10'}`;
}

// Days for the map. Without a forecast (e.g. the daily request limit) the map still works:
// the next 7 dates, sites without a rating, streamlines and stations as usual.
function mapDays() {
  const first = S.ov ? fromToday(Object.values(S.ov.days)[0]) : [];
  if (first.length) return first;
  return Array.from({ length: 7 }, (_, i) => {
    const date = isoDay(i);
    return { date, sunrise: null, hours: Array.from({ length: 12 }, (_, k) => ({ hour: 7 + k, daylight: true })) };
  });
}

// The hour "now" stands for: today's current hour (from :30 the next one), kept within the
// daylight hours that have a forecast, so at night it's the nearest one.
function nowHour() {
  const day = mapDays()[0];
  const hrs = day ? day.hours.filter((h) => h.daylight).map((h) => h.hour) : [];
  const d = new Date(), cur = d.getHours() + (d.getMinutes() >= 30 ? 1 : 0);
  return hrs.length ? hrs.reduce((best, h) => (Math.abs(h - cur) < Math.abs(best - cur) ? h : best), hrs[0]) : cur;
}
// Day and hour the map shows.
function mapSel() {
  if (S.mapHour === 'now') return { di: 0, hour: nowHour() };
  return { di: dayIndex(mapDays(), S.mapDay), hour: S.mapHour };
}

function mapView() {
  const first = mapDays();
  const di = mapSel().di;
  const day = first[di];
  const chips = first.map((d, i) => { const p = dayParts(d.date); return `<button type="button" class="chip${p.weekend ? ' wknd' : ''}" data-mapday="${d.date}" aria-pressed="${i === di}">${dayName(d.date)} <b>${p.dd}</b></button>`; }).join('');
  const hours = day ? day.hours.filter((h) => h.daylight).map((h) => h.hour) : [];
  const hourSel = `<label class="sel-wrap"><span class="sr">${S.lang === 'hr' ? 'Sat' : 'Hour'}</span><select id="map-hour" class="input">
      <option value="day"${S.mapHour === 'day' ? ' selected' : ''}>${t().mapAllDay}</option>
      <option value="now"${S.mapHour === 'now' ? ' selected' : ''}>${t().mapNow(pad2(nowHour()))}</option>
      ${hours.map((h) => `<option value="${h}"${S.mapHour === h ? ' selected' : ''}>${pad2(h)}:00</option>`).join('')}
    </select></label>`;
  const o = S.mapOpts;
  const toggles = `<div class="toggles">
      <button type="button" class="tog" data-maplayer="thermals" aria-pressed="${o.thermals}">${t().mapThermals}</button>
      <button type="button" class="tog" data-maplayer="stations" aria-pressed="${o.stations}">${t().mapStations}</button>
      <button type="button" class="tog" data-maplayer="wind" aria-pressed="${o.wind}">${t().mapWind}</button>
      ${o.wind ? `<button type="button" class="tog" data-act="wind-anim" aria-pressed="${windAnimOn()}">${t().mapWindAnim}</button>` : ''}
      <button type="button" class="tog" data-maplayer="airspace" aria-pressed="${o.airspace}">${t().mapAir}</button>
      ${o.airspace ? `<button type="button" class="tog" data-act="air-all" aria-pressed="${!!o.airAll}">${t().airAll}</button>` : ''}
      ${o.wind ? `<label class="sel-wrap"><span class="sr">${t().mapWindLevel}</span><select id="map-wlevel" class="input">${M.WIND_LEVELS.map((l) => `<option value="${l}"${o.windLevel === l ? ' selected' : ''}>${t().windLevels[l]}</option>`).join('')}</select></label>` : ''}
      <div class="seg" role="group"><button type="button" data-mapbase="topo" aria-pressed="${o.base === 'topo'}">${t().mapTerrain}</button><button type="button" data-mapbase="osm" aria-pressed="${o.base === 'osm'}">${t().mapStreet}</button></div>
    </div>`;
  const legend = ['go', 'maybe', 'no'].map((k) => `<span><i class="dot st-${k}"></i>${t().state[k]}</span>`).join('');
  return `<section class="mapbar"><div class="chips" role="group">${chips}</div><div class="mapbar-row">${hourSel}${toggles}</div></section>
    <div id="map-slot" class="map-slot"></div>
    <div class="legend">${legend}<span>${S.mapHour === 'day' ? t().mapHint : `${t().mapPinWind} ${t().mapHint}`}</span></div>
    ${o.thermals ? `<p class="hint">${t().mapThermalNote}</p>` : ''}
    ${o.stations ? obsLateNote() : ''}
    ${o.wind ? windLegend() : ''}
    ${o.airspace ? airLegend() : ''}`;
}

// ---------- wind streamlines ----------
// Animated by default. Phones with "reduce motion" or a battery saver that removes animations
// get still arrows until the pilot turns animation on; the choice is remembered.
function windAnimOn() {
  if (typeof S.mapOpts.windAnim === 'boolean') return S.mapOpts.windAnim;
  return !matchMedia('(prefers-reduced-motion: reduce)').matches;
}
// GitHub prepares the wind field a few times a day (tools/wind.py: ICON 0.25° for the whole
// area; tools/aladin_si.py: ALADIN-SI ~9 km over the north) as static files, so streamlines
// cost no forecast requests. Only when those files are missing or no longer looked after
// (prepFresh) does the browser download a coarser field from Open-Meteo itself.
function windModel() { const m = M.MODELS[S.model]; return m.local || m.fine ? 'icon_seamless' : S.model; }
function windKey() { return `static|${S.mapOpts.windLevel}`; }
async function getJson(url) {
  const r = await fetch(url, { cache: 'no-cache' });
  if (!r.ok) throw new Error(r.status);
  return r.json();
}
// Decode one prepared file: signed bytes in base64, [hour][point], in steps of `unit` km/h.
function unpackWind(doc) {
  const raw = Uint8Array.from(atob(doc.u), (c) => c.charCodeAt(0)), rawV = Uint8Array.from(atob(doc.v), (c) => c.charCodeAt(0));
  return { ...doc, u: new Int8Array(raw.buffer), v: new Int8Array(rawV.buffer) };
}
async function loadWind() {
  const key = windKey(), level = S.mapOpts.windLevel;
  if (S.wind && (S.wind.key === key || S.wind.loading === key)) return;
  S.wind = { key: null, loading: key };
  let icon = null, aladin = null;
  try {
    icon = unpackWind(await getJson(`data/wind/icon-${level}.json`));
    if (!prepFresh(icon)) icon = null;
  } catch (e) { icon = null; }
  try {
    aladin = unpackWind(await getJson(`data/wind/aladin-${level}.json`));
    if (Date.now() - Date.parse(aladin.run) > 30 * 3600e3) aladin = null;
  } catch (e) { aladin = null; }
  if (icon) {
    S.wind = { key, kind: 'static', icon, aladin, fields: {} };
  } else {
    // Fallback: the browser fetches a coarse ICON field (one request, kept 3 hours).
    const fkey = `direct|${windModel()}|${M.WIND_GRID.step}`;
    const cached = store.get('wind', null);
    try {
      let data;
      if (cached && cached.key === fkey && Date.now() - cached.t < 3 * 3600e3) data = cached.data;
      else { data = await M.fetchWindGrid(windModel()); store.set('wind', { key: fkey, t: Date.now(), data }); }
      S.wind = { key, kind: 'direct', direct: data, aladin, fields: {} };
    } catch (e) {
      if (cached && cached.key === fkey) S.wind = { key, kind: 'direct', direct: cached.data, aladin, fields: {} };
      else if (aladin) S.wind = { key, kind: 'aladin', aladin, fields: {} };
      else S.wind = { key: null, error: key, reason: e.limit ? t().limitNote(e.limit.kind, timeStr(e.limit.until)) : t().mapWindFail };
      if (e.limit) setLimit(e.limit);
    }
  }
  if (route().view === 'map') render();
}
function gridAt(doc, time) {
  const idx = doc.times.indexOf(time);
  if (idx < 0) return null;
  const n = doc.grid.nLat * doc.grid.nLon, u = new Float32Array(n), v = new Float32Array(n);
  for (let k = 0; k < n; k++) {
    const a = doc.u[idx * n + k], b = doc.v[idx * n + k];
    if (a === -128 || b === -128) { u[k] = NaN; v[k] = NaN; } else { u[k] = a * doc.unit; v[k] = b * doc.unit; }
  }
  return { ...doc.grid, u, v };
}
// The same object for the same hour and height, so re-renders don't restart the animation.
function windField(date, hour) {
  if (!S.mapOpts.wind) return null;
  const key = windKey();
  if (!S.wind || (S.wind.key !== key && S.wind.loading !== key && S.wind.error !== key)) { loadWind(); return null; }
  if (S.wind.key !== key) return null;
  const time = `${date}T${pad2(hour === 'day' ? 13 : hour)}:00`;
  if (S.wind.fields[time] !== undefined) return S.wind.fields[time];
  const grids = [];
  if (S.wind.aladin) { const g = gridAt(S.wind.aladin, time); if (g) grids.push(g); }
  if (S.wind.kind === 'static') { const g = gridAt(S.wind.icon, time); if (g) grids.push(g); }
  if (S.wind.kind === 'direct') {
    const idx = S.wind.direct.times.indexOf(time);
    if (idx >= 0) grids.push(M.windAtHour(S.wind.direct, S.mapOpts.windLevel, idx));
  }
  S.wind.fields[time] = grids.length ? { grids } : null;
  return S.wind.fields[time];
}
function windSource() {
  const w = S.wind;
  if (!w || !w.key) return '';
  const parts = [];
  if (w.kind === 'static') parts.push(t().windSrcIcon);
  if (w.kind === 'direct') parts.push(t().windSrcDirect);
  if (w.aladin) parts.push(t().windSrcAladin);
  return parts.join(' · ');
}
function windLegend() {
  let lo = 0;
  const parts = WIND_COLORS.map(([lim, col]) => {
    const label = lim === Infinity ? `> ${wNum(lo)}` : `${wNum(lo)}–${wNum(lim)}`;
    lo = lim;
    return `<span><i class="wind-sw" style="background:${col}"></i>${label}</span>`;
  }).join('');
  const state = S.wind && S.wind.error ? `<span class="v-warn">${S.wind.reason}</span>` : !S.wind || !S.wind.key ? `<span>${t().loading}</span>` : '';
  const src = windSource();
  return `<div class="legend wind-legend"><span><b>${t().mapWind}</b> (${unitLabel()}, ${t().windLevels[S.mapOpts.windLevel]}${S.mapHour === 'day' ? ', 13:00' : ''})</span>${parts}${state}</div>
    <p class="hint">${t().mapWindNote}${src ? ` ${t().windSrc}: ${src}.` : ''}</p>`;
}

function allStations() { return [...(S.obs?.stations || []), ...(S.club || [])]; }
function freshStations() {
  const now = Date.now();
  return allStations()
    .map((s) => ({ ...s, age: (now - Date.parse(s.time)) / 60000 }))
    .filter((s) => s.ws != null && s.age < 360 && Number.isFinite(s.lat));
}
// Station data older than 2 hours is still shown, but marked as late.
const OBS_LATE = 120;
function obsLateNote() {
  const all = allStations();
  if (!all.length) return '';
  const newest = Math.max(...all.map((s) => Date.parse(s.time)));
  return (Date.now() - newest) / 60000 > OBS_LATE ? `<p class="hint v-warn">${t().obsOld(timeStr(newest))}</p>` : '';
}

// OpenWindMap asks for a visible credit with a link wherever its data is shown.
function srcLabel(s) {
  if (s.src === 'club') return `<a href="${esc(httpsUrl(s.url, 'https://flumen.club/'))}" target="_blank" rel="noopener">${esc(s.org || 'flumen.club')}</a>`;
  return s.src === 'OpenWindMap' ? '<a href="https://www.openwindmap.org" target="_blank" rel="noopener">OpenWindMap</a>' : esc(s.src);
}

function stationWind(s) {
  if (s.ws < 1) return `<span class="dim">${t().calm}</span>`;
  return `<span class="wind">${arrow(s.wd)}${wNum(s.ws)} ${unitLabel()}</span>${s.wg ? ` <span class="dim">${t().gustShort} ${wNum(s.wg)}</span>` : ''}`;
}

// Wind at the launch for the chosen hour, under its map pin: the site's own forecast at launch
// height, coloured like the hourly table (limits and direction against the launch).
function pinWind(h, site) {
  const p = prof();
  let c = h.ws > p.wind ? 'v-bad' : h.ws > p.wind * 0.8 ? 'v-warn' : 'v-ok';
  const di = M.dirIssue(h.ws, h.wd, site); if (di) { if (di[0] === 2) c = 'v-bad'; else if (c === 'v-ok') c = 'v-warn'; }
  return `<span class="pin-wind ${c}">${h.ws >= 1 ? arrow(h.wd) : ''}${h.ws < 1 ? '0' : wNum(h.ws)}</span>`;
}

function mapData() {
  const first = mapDays();
  const { di, hour } = mapSel(), date = first[di]?.date;
  const sites = allSites().map((s) => {
    const d = ovDays(s.id)[di] || { hours: [], summary: { state: 'nodata', topAgl: 0, rating: 0 } };
    const h = hour === 'day' ? null : d.hours.find((x) => x.hour === hour);
    const state = hour === 'day' ? d.summary.state : h ? h.state : 'nodata';
    const sum = d.summary;
    const info = hour === 'day'
      ? `${windowText(sum.window)}${sum.topAgl >= 150 ? ` · ${t().thermalsTo(m50(sum.top))}` : ''}`
      : h && h.a ? `${degLabel(h.wd, S.lang)} ${F.w(h.ws)}${M.usableThermal(h.a) ? ` · ${t().thermalsTo(m50(h.a.top))}` : ''}` : '';
    return {
      id: s.id, lat: s.lat, lon: s.lon, name: s.name,
      icon: `<div class="pin st-${state}">${rose(s.dirs, '', false, s.dirsWarn)}${h && h.ws != null ? pinWind(h, s) : ''}</div>`,
      popup: `<div class="pop"><b>${esc(s.name)}</b><span class="dim">${Math.round(s.elev)} m · ${dirsText(s.dirs)}</span>${siteTag(s) ? `<span class="v-warn">${siteTag(s)}</span>` : ''}<span><span class="pill st-${state}">${t().state[state]}</span> ${stars(hour === 'day' ? sum.rating : 0)}</span>${info ? `<span>${info}</span>` : ''}<a href="${hrefFor(s, date)}">${t().mapOpen} →</a><button type="button" class="btn small" data-act="nav" data-id="${esc(s.id)}">${IC.nav}${t().navBtn}</button></div>`,
    };
  });
  const stations = S.mapOpts.stations ? freshStations().map((s) => ({
    lat: s.lat, lon: s.lon, name: s.name,
    icon: `<div class="stn${s.age > OBS_LATE ? ' old' : ''}">${s.ws >= 1 ? arrow(s.wd) : ''}<b>${s.ws < 1 ? '0' : wNum(s.ws)}</b></div>`,
    popup: `<div class="pop"><b>${esc(s.name)}</b><span class="dim">${srcLabel(s)}${s.elev ? ` · ${Math.round(s.elev)} m` : ''} · ${t().ago(Math.round(s.age))}</span><span>${stationWind(s)}${s.t != null ? ` · ${Math.round(s.t)} °C` : ''}</span></div>`,
  })) : [];
  const ref = first[di];
  return {
    sites, stations, base: S.mapOpts.base,
    focus: mapFocus(route()),
    kk7: S.mapOpts.thermals && ref ? kk7Layer(ref.date, hour, ref.sunrise) : null,
    airspace: S.mapOpts.airspace ? airData() : null,
    wind: ref ? windField(ref.date, hour) : null,
    windAnim: windAnimOn(),
    failText: t().mapFail,
    zoomHint: t().mapZoomHint, zoomBtn: t().mapZoomBtn,
    onAction: handleClick, // Leaflet stops clicks inside popups from reaching the document
    pointPopup: (lat, lon) => `<div class="pop"><b>${t().mapPoint}</b><span class="dim num">${lat.toFixed(3)}, ${lon.toFixed(3)}</span><a href="#point=${lat.toFixed(4)},${lon.toFixed(4)}&day=${date}">${t().mapOpen} →</a><button type="button" class="btn small" data-act="add-site-at" data-lat="${lat.toFixed(4)}" data-lon="${lon.toFixed(4)}">${t().pointSave}</button>${S.mapOpts.airspace ? airList(lat, lon, true) : ''}</div>`,
  };
}

// ---------- site view ----------
function pickHour(hours, sum) {
  const day = hours.filter((h) => h.daylight);
  if (S.hour != null && hours.some((h) => h.hour === S.hour)) return S.hour;
  if (sum.window) return Math.floor((sum.window.from + sum.window.to - 1) / 2);
  return (day.find((h) => h.hour === 13) || day[Math.floor(day.length / 2)] || hours[12] || {}).hour ?? 12;
}

// Map link from a site page: opens the map on that site, on the same day.
function mapHrefFor(site, day = null) {
  const f = site.point ? `${site.lat.toFixed(4)},${site.lon.toFixed(4)}` : encodeURIComponent(site.id);
  return `#view=map${day ? `&day=${day}` : ''}&focus=${f}`;
}
function mapFocus(r) {
  if (!r.focus) return null;
  const pt = r.focus.split(',').map(Number);
  if (pt.length === 2 && pt.every(Number.isFinite)) return { key: r.focus, lat: pt[0], lon: pt[1] };
  const s = findSite(r.focus);
  return s ? { key: r.focus, id: s.id, lat: s.lat, lon: s.lon } : null;
}

function siteHead(site, day = null) {
  const fav = S.favs.includes(site.id);
  const actions = [
    `<a class="btn small map-btn" href="${mapHrefFor(site, day)}">${IC.pin}${t().showOnMap}</a>`,
    `<button type="button" class="btn small map-btn" data-act="nav">${IC.nav}${t().navBtn}</button>`,
    `<button type="button" class="icon-btn" data-act="share-site" aria-label="${t().shareForecast}" title="${t().shareForecast}">${IC.share}</button>`,
    site.point ? `<button type="button" class="btn small" data-act="add-site-at" data-lat="${site.lat.toFixed(4)}" data-lon="${site.lon.toFixed(4)}" data-elev="${site.elev}">${t().pointSave}</button>` : '',
    !site.point ? `<button type="button" class="icon-btn" data-act="fav" aria-pressed="${fav}" aria-label="${fav ? t().favRemove : t().favAdd}" title="${fav ? t().favRemove : t().favAdd}">${IC.star}</button>` : '',
    site.custom ? `<button type="button" class="icon-btn" data-act="edit-site" data-id="${esc(site.id)}" aria-label="${t().edit}" title="${t().edit}">${IC.edit}</button>` : '',
  ].join('');
  return `<section class="site-head">
    ${rose(site.dirs, 'rose-big', true, site.dirsWarn)}
    <div>
      <h1>${esc(site.name)}</h1>
      <p>${site.point ? t().ground(Math.round(site.elev)) : t().launch(Math.round(site.elev))}${site.dirs.length ? ` · ${t().faces}: <b>${dirsText(site.dirs)}</b>` : ''}${site.dirsWarn?.length ? ` · ${t().facesWarn}: ${dirsText(site.dirsWarn)}` : ''}</p>
      ${site.point ? `<p class="warn">${t().pointNote}</p>` : ''}
      ${site.check ? `<p class="warn">${t().check}</p>` : ''}
      ${site.note ? `<p>${esc(tr(site.note))}</p>` : ''}
    </div>
    <div class="site-actions">${actions}</div>
  </section>`;
}

function pointPending(r) {
  const st = S.points[r.point.key];
  return `<p class="boot">${st === 'error' ? t().pointFail : t().pointLoading}</p>`;
}
// A #site= link to a launch Termika doesn't know (mistyped, or someone's own site, which lives
// only on their device).
function siteUnknown() {
  return `<p class="boot">${t().siteUnknown}</p><p><a class="btn" href="#">${t().siteUnknownBack}</a></p>`;
}

function agreement(date) {
  if (!S.dt) return null;
  let go = 0, n = 0;
  for (const m of Object.keys(S.dt.days)) {
    const d = S.dt.days[m].find((x) => x.date === date);
    if (!d || d.summary.state === 'nodata') continue;
    n++;
    if (d.summary.state === 'go') go++;
  }
  return n ? { go, n } : null;
}

function ensSummary(site, day) {
  const e = ensFor(site);
  if (!e) return null;
  const at = (h) => e.prob[`${day.date}T${pad2(h)}:00`];
  const w = day.summary.window;
  if (w) {
    const v = [];
    for (let h = w.from; h < w.to; h++) if (at(h) != null) v.push(at(h));
    if (v.length) return { p: v.reduce((a, b) => a + b, 0) / v.length, text: t().ensWin(windowText(w)) };
  }
  let best = null;
  for (const h of day.hours.filter((x) => x.daylight)) { const p = at(h.hour); if (p != null && (!best || p > best.p)) best = { p, hour: h.hour }; }
  return best ? { p: best.p, text: t().ensMax(pad2(best.hour)) } : null;
}

// Club stations within 5 km of the launch that don't report: name them, so a pilot knows a
// station exists but is down, instead of it silently missing from the list.
function downStations(site) {
  if (!S.club) return []; // the club data didn't load, so nothing is known
  const now = Date.now();
  return CLUB_STATIONS.map((c) => ({ c, d: distKm(site, c) })).filter((x) => x.d <= 5).sort((a, b) => a.d - b.d)
    .map(({ c, d }) => {
      const r = S.club.find((s) => s.id === 'club:' + c.id);
      if (r && (now - Date.parse(r.time)) / 60000 < 360) return null; // reporting: it's in the list
      return { c, d, last: r ? Date.parse(r.time) : null };
    })
    .filter(Boolean).slice(0, 2);
}
function lastSeen(ms) {
  if (Date.now() - ms > 30 * 864e5) return new Date(ms).toLocaleDateString(locale(), { day: 'numeric', month: 'numeric', year: 'numeric' });
  return timeStr(ms);
}
function downNotes(site) {
  return downStations(site).map(({ c, d, last }) => {
    const where = d < 1 ? t().stnHere : t().stnKm(Math.round(d));
    const who = [c.org, where].filter(Boolean).join(', ');
    return `<p class="hint v-warn">${last ? t().stnDown(esc(c.name), esc(who), lastSeen(last)) : t().stnSilent(esc(c.name), esc(who))}</p>`;
  }).join('');
}

function liveSection(site) {
  const st = freshStations().map((s) => ({ ...s, d: distKm(site, s) })).filter((s) => s.d <= 70).sort((a, b) => a.d - b.d);
  let list = st.slice(0, 4);
  const mountain = st.find((s) => (s.elev || 0) >= 500);
  if (mountain && !list.includes(mountain)) list = [...list.slice(0, 3), mountain];
  if (!S.obs && !S.club) return '';
  const down = downNotes(site);
  const rows = list.map((s) => `<li>
      <span class="live-name"><b>${esc(s.name)}</b><small>${s.elev ? `${Math.round(s.elev)} m · ` : ''}${Math.round(s.d)} km · ${srcLabel(s)}</small></span>
      <span class="live-wind">${stationWind(s)}</span>
      <span class="dim num">${s.t != null ? `${Math.round(s.t)} °C` : ''}</span>
      <span class="${s.age > OBS_LATE ? 'v-warn' : 'dim'}">${t().ago(Math.round(s.age))}</span>
    </li>`).join('');
  return `<section class="card"><h2>${t().live}</h2><p class="hint">${t().liveHint}</p>${obsLateNote()}${down}${rows ? `<ul class="live">${rows}</ul>` : `<p class="hint" style="margin:0">${t().liveNone}</p>`}</section>`;
}

// The day a launch page shows: the one in the address, else today. If that day isn't in the forecast (an
// old link, or a page left open overnight), `missing` says so and the page shows today with a note.
function shownDay(site, want) {
  const days = fromToday(siteDays(site));
  const di = dayIndex(days, want);
  return { days, di, date: days[di]?.date || want, missing: !!want && days.length > 0 && days[di].date !== want };
}

function detailView(site, want) {
  const { days, di, date, missing } = shownDay(site, want);
  const head = siteHead(site, date) + (missing ? `<div class="banner" role="status">${(want < isoDay() ? t().dayPassed : t().dayAhead)(dayParts(want).full, dayParts(date).full)}</div>` : '');
  if (!days[di]) {
    const L = S.dtStatus === 'error' && S.limit;
    const msg = L ? (shortLimit(L) ? t().loading : t().limitNote(L.kind, timeStr(L.until)))
      : S.dtStatus === 'error' && (S.ovStatus === 'error' || site.point) ? t().error(esc(S.ovError || '')) : t().loading;
    return head + `<p class="boot">${msg}</p>`;
  }
  const dm = S.dmodel && S.dt?.siteId === site.id && S.dt.days[S.dmodel] ? S.dmodel : S.model;
  const mdays = dm === S.model ? days : S.dt.days[dm];
  const baseDay = days[di];
  const tabs = `<nav class="daytabs" role="tablist">${days.map((d, i) => { const p = dayParts(d.date); const st = (mdays.find((x) => x.date === d.date) || {}).summary?.state || 'nodata'; return `<a role="tab" class="daytab st-${st}" aria-selected="${i === di}" href="${hrefFor(site, d.date)}">${dayName(d.date)}<b>${p.dd}</b></a>`; }).join('')}</nav>`;
  const modelBar = dm === S.model ? '<div id="model-bar"></div>' : `<div class="model-bar" id="model-bar"><span>${t().shown}: <b>${M.MODELS[dm].label}</b> <span class="dim">(${modelLong(dm)})</span></span><button type="button" class="btn small" data-model="">${t().backToMain(M.MODELS[S.model].label)}</button></div>`;
  const rise = baseDay.sunrise ? +baseDay.sunrise.slice(11, 13) : 7;
  const set = baseDay.sunset ? +baseDay.sunset.slice(11, 13) + 1 : 18;
  const cols = baseDay.hours.filter((h) => h.hour >= rise && h.hour <= set);
  const live = di === 0 ? liveSection(site) : '';
  const day = mdays.find((d) => d.date === baseDay.date);
  if (!day || day.summary.state === 'nodata') {
    return head + tabs + modelBar + `<section class="card"><p class="hint" style="margin:0">${t().modelNoDay(M.MODELS[dm].label)}</p></section>` + live + compare(site, baseDay.date, cols, dm) + airspaceCard(site) + links(site);
  }
  const sum = day.summary;
  const ag = agreement(day.date);
  const en = ensSummary(site, day);
  const gr = groundFor(site, day.date);
  const fg = fogSummary(day, dm);
  const agCls = ag ? (ag.go / ag.n >= 0.7 ? 'v-ok' : ag.go / ag.n >= 0.4 ? 'v-warn' : 'v-bad') : '';
  const enCls = en ? (en.p >= 0.7 ? 'v-ok' : en.p >= 0.4 ? 'v-warn' : 'v-bad') : '';
  // Each label opens a short explanation of that figure under the grid.
  const kt = (k, label) => `<button type="button" class="kpi-q" data-act="kpi-help" data-k="${k}" aria-expanded="${S.kpiHelp === k}" aria-controls="kpi-help">${label}</button>`;
  // Three groups: when and how well you can fly, how sure the forecast is, ground and visibility.
  const thermal = sum.topAgl >= 150
    ? [`${m50(sum.top)} m`, [t().aboveLaunch(m50(sum.topAgl)), sum.wstar > 0.2 ? `${dec1(sum.wstar)} m/s` : null, sum.base ? t().baseAt(m50(sum.base)) : t().blueKpi].filter(Boolean).join(' · ')]
    : ['–', t().noThermals];
  const group = (title, items) => (items.some(Boolean) ? `<div class="kpi-group"><h3>${title}</h3><dl class="kpis">${items.join('')}</dl></div>` : '');
  const kpis = group(t().gFly, [
    `<div><dt>${kt('window', t().window)}</dt><dd class="num">${sum.window ? windowText(sum.window) : t().noWindow}${sum.rating ? `<small>${stars(sum.rating)}</small>` : ''}</dd></div>`,
    `<div><dt>${kt('thermal', t().thermalKpi)}</dt><dd class="num">${thermal[0]}<small>${thermal[1]}</small></dd></div>`,
  ]) + group(t().gSure, [
    ag ? `<div><dt>${kt('agree', t().agree)}</dt><dd class="num ${agCls}">${ag.go}/${ag.n}<small>${t().agreeText(ag.go, ag.n)}</small></dd></div>` : '',
    en ? `<div><dt>${kt('ens', t().ens)}</dt><dd class="num ${enCls}">${Math.round(en.p * 100)} %<small>${en.text} · ${t().ensSrc}</small></dd></div>` : '',
  ]) + group(t().gGround, [
    gr ? groundKpi(gr).replace('%KT%', kt('ground', t().groundKpi)) : '',
    fg ? `<div><dt>${kt('fog', t().fogKpi)}</dt><dd class="${fg.cls}">${fg.main}<small>${fg.note}</small></dd></div>` : '',
  ]) + (S.kpiHelp && t().kpiHelp[S.kpiHelp] ? `<p class="kpi-help" id="kpi-help">${t().kpiHelp[S.kpiHelp]}</p>` : '');
  const reasonLine = sum.mainReason ? `<span>${t().mainReason}: ${t().short[sum.mainReason]}</span>` : '';
  const sun = baseDay.sunrise && baseDay.sunset ? `<span class="dim">${t().sun} ${esc(baseDay.sunrise.slice(11, 16))}–${esc(baseDay.sunset.slice(11, 16))}</span>` : '';
  const summary = `<section class="summary st-${sum.state}"><div class="verdict"><span class="pill">${t().state[sum.state]}</span><span>${dayParts(day.date).full}</span>${reasonLine}${sun}</div>${kpis}</section>`;
  const hours = day.hours.filter((h) => h.hour >= rise && h.hour <= set);
  const sel = pickHour(hours, sum);
  return head + tabs + modelBar + summary + live + hourlyTable(site, hours, sel) + altitudeGrid(site, hours, sel) + hourDetail(site, hours.find((h) => h.hour === sel)) + compare(site, baseDay.date, cols, dm) + airspaceCard(site) + links(site);
}

function hourlyTable(site, hours, sel) {
  const p = prof();
  const cls = (h) => (h.hour === sel ? ' class="sel"' : '');
  const windCls = (h) => {
    let c = h.ws > p.wind ? 'v-bad' : h.ws > p.wind * 0.8 ? 'v-warn' : 'v-ok';
    const di = M.dirIssue(h.ws, h.wd, site); if (di) { if (di[0] === 2) c = 'v-bad'; else if (c === 'v-ok') c = 'v-warn'; }
    return c;
  };
  const w = (ws, wd, c) => (ws == null ? '<span class="dim">–</span>' : `<span class="wind ${c}">${arrow(wd)}${wNum(ws)}</span>`);
  const lim = (v, l) => (v > l ? 'v-bad' : v > l * 0.8 ? 'v-warn' : 'v-ok');
  const sym = { go: '✓', maybe: '!', no: '✕', night: '·', nodata: '?' };
  const e = ensFor(site);
  const rows = [
    ['state', (h) => `<span class="sq st-${h.state}" title="${t().state[h.state]}">${sym[h.state]}</span>`],
    e ? ['ens', (h) => { const v = e.prob[h.time]; return v == null ? '<span class="dim">–</span>' : `<span class="${v >= 0.7 ? 'v-ok' : v >= 0.4 ? 'v-warn' : 'v-bad'}">${Math.round(v * 100)}</span>`; }] : null,
    ['wind', (h) => w(h.ws, h.wd, windCls(h))],
    ['gust', (h) => (h.gust == null ? '–' : `<span class="${h.gust > p.gust || h.gust - h.ws > p.spread ? 'v-bad' : h.gust > p.gust * 0.8 || h.gust - h.ws > p.spread * 0.7 ? 'v-warn' : 'v-ok'}">${wNum(h.gust)}</span>`)],
    ['air', (h) => (h.a ? w(h.a.airMax.ws, h.a.airMax.wd, lim(h.a.airMax.ws, p.air)) : '–')],
    ['l850', (h) => (h.a?.l850 ? w(h.a.l850.ws, h.a.l850.wd, 'dim') : '–')],
    ['l700', (h) => (h.a?.l700 ? w(h.a.l700.ws, h.a.l700.wd, 'dim') : '–')],
    // A top with thermals under 1 m/s is grey: the summary and the list don't count it.
    ['top', (h) => (!h.a || h.a.topAgl < 150 ? '<span class="dim">–</span>' : M.usableThermal(h.a) ? m50(h.a.top) : `<span class="dim" title="${esc(t().weakTip)}">${m50(h.a.top)}</span>`), 'sep'],
    // Cumulus base; "blue" only when there are thermals without cumulus, "no Cu" under an overcast sky.
    ['base', (h) => (!h.a ? '–' : h.a.cu ? m50(h.a.base) : h.a.topAgl < 150 ? '<span class="dim">–</span>'
      : `<span class="dim" title="${esc(t().blueTip)}">${(h.cc ?? 0) >= 80 ? t().noCuShort : t().blueShort}</span>`)],
    ['wstar', (h) => (h.a && h.a.wstar > 0.2 ? dec1(h.a.wstar) : '<span class="dim">–</span>')],
    ['cloud', (h) => (h.cc == null ? '–' : `${esc(h.cc)}<span class="dim"> (${esc(h.ccl ?? '–')})</span>`), 'sep'],
    // Any rain or snow rules the hour out; ❄ marks snow. The figure is for the hour before.
    ['rain', (h) => (h.pr > 0 ? `<span class="v-bad">${M.isSnow(h) ? '❄\u202f' : ''}${F.mm(h.pr)}</span>` : '<span class="dim">–</span>')],
    ['vis', (h) => visCell(h)],
    ['cape', (h) => (h.cape >= 50 ? `<span class="${h.cape >= 1500 ? 'v-bad' : h.cape >= 500 ? 'v-warn' : ''}">${Math.round(h.cape)}</span>` : '<span class="dim">–</span>')],
    ['temp', (h) => (h.T == null ? '–' : Math.round(h.T))],
  ].filter(Boolean);
  const ADV = ['ens', 'l850', 'l700', 'vis', 'cape', 'temp'];
  const nAdv = rows.filter(([k]) => ADV.includes(k)).length;
  const shown = S.tableAll ? rows : rows.filter(([k]) => !ADV.includes(k));
  const unitFor = (k) => (['wind', 'gust', 'air', 'l850', 'l700'].includes(k) ? ` <span class="dim">${unitLabel()}</span>` : k === 'top' || k === 'base' ? ' <span class="dim">m</span>' : '');
  const body = shown.map(([k, f, sep]) => `<tr${sep === 'sep' ? ' class="sep"' : ''}><th scope="row">${t().rows[k]}${unitFor(k)}</th>${hours.map((h) => `<td${cls(h)}>${f(h)}</td>`).join('')}</tr>`).join('');
  return `<section class="card"><div class="card-head"><h2>${t().hourly}</h2>${unitSeg()}</div><div class="table-scroll" id="hscroll"><table class="htable">
    <thead><tr><th scope="row"></th>${hours.map((h) => `<th${cls(h)}><button type="button" data-hour="${h.hour}" aria-pressed="${h.hour === sel}">${pad2(h.hour)}</button></th>`).join('')}</tr></thead>
    <tbody>${body}</tbody></table></div>
    <button type="button" class="btn small more-rows" data-act="table-all" aria-expanded="${S.tableAll}">${S.tableAll ? t().fewerRows : t().moreRows(nAdv)}</button></section>`;
}

// Fog and visibility over the daylight hours of a day, from the shown model.
function fmtVis(v) {
  if (v < 1000) return `${Math.max(100, Math.round(v / 100) * 100)} m`;
  const km = (v / 1000).toFixed(1);
  return `${S.lang === 'hr' ? km.replace('.', ',') : km} km`;
}
function fogSummary(day, model) {
  const hrs = day.hours.filter((h) => h.daylight && h.state !== 'nodata');
  if (!hrs.length) return null;
  const vis = hrs.map((h) => h.vis).filter((v) => v != null);
  const min = vis.length ? Math.min(...vis) : null;
  const fog = hrs.filter((h) => M.isFog(h)).map((h) => h.hour);
  const label = M.MODELS[model]?.label || '';
  if (fog.length) return { cls: 'v-bad', main: t().fogHours(fog[0], fog[fog.length - 1] + 1), note: min != null ? t().visMin(fmtVis(min)) : t().fogCodeOnly(label) };
  if (min == null && !hrs.some((h) => h.code != null)) return { cls: '', main: '–', note: t().fogNoData(label) };
  const low = hrs.filter((h) => h.vis != null && h.vis < 5000).map((h) => h.hour);
  if (low.length) return { cls: 'v-warn', main: t().hazeHours(low[0], low[low.length - 1] + 1), note: t().visMin(fmtVis(min)) };
  return { cls: 'v-ok', main: t().fogNone, note: min != null ? t().visMin(fmtVis(min)) : t().fogCodeOnly(label) };
}

// Visibility in km under 10 km (red under 1.5 km, yellow under 5 km); fog is named.
function visCell(h) {
  const fog = M.isFog(h);
  const km = h.vis != null ? h.vis / 1000 : null;
  const txt = km == null ? '' : km < 10 ? (S.lang === 'hr' ? km.toFixed(1).replace('.', ',') : km.toFixed(1)) : '';
  if (fog) return `<span class="v-bad" title="${t().fogTip}">${t().fogShort}</span>`;
  if (km == null || km >= 10) return '<span class="dim">–</span>';
  return `<span class="${km < 1.5 ? 'v-bad' : km < 5 ? 'v-warn' : ''}">${txt}</span>`;
}

function altitudeGrid(site, hours, sel) {
  const p = prof();
  const zs = M.altitudeLevels(hours, site);
  const cls = (h, extra = '') => { const c = [extra, h.hour === sel ? 'sel' : ''].filter(Boolean).join(' '); return c ? ` class="${c}"` : ''; };
  const rows = zs.map((z) => {
    const launch = z === site.elev;
    const cells = hours.map((h) => {
      const c = M.conditionsAt(h, z, site);
      if (!c || c.ws == null) return `<td${cls(h)}><span class="dim">–</span></td>`;
      const limit = launch ? p.wind : p.air;
      const v = c.ws > limit ? 'v-bad' : c.ws > limit * 0.8 ? 'v-warn' : 'v-ok';
      const lay = c.cloud ? 'lay-cu' : c.thermal ? 'lay-th' : '';
      const tip = `${launch ? t().altLaunch : z + ' m'} · ${pad2(h.hour)}:00 · ${degLabel(c.wd, S.lang)} ${F.w(c.ws)}${c.T != null ? ` · ${Math.round(c.T)} °C` : ''}${c.cloud ? ' · ' + t().altCloud : c.thermal ? ' · ' + t().altThermal : ''}`;
      return `<td${cls(h, lay)} title="${esc(tip)}"><span class="wind ${v}">${arrow(c.wd)}${wNum(c.ws)}</span></td>`;
    }).join('');
    const label = launch ? `${t().altLaunch} <span class="dim">${Math.round(site.elev)} m</span>` : `${z} m`;
    return `<tr${launch ? ' class="launch-row"' : ''}><th scope="row">${label}</th>${cells}</tr>`;
  }).join('');
  const head = `<thead><tr><th scope="row"><span class="dim">${unitLabel()}</span></th>${hours.map((h) => `<th${cls(h)}><button type="button" data-hour="${h.hour}" aria-pressed="${h.hour === sel}">${pad2(h.hour)}</button></th>`).join('')}</tr></thead>`;
  return `<section class="card"><h2>${t().alt}</h2><p class="hint">${t().altHint} ${t().altReach(site.windy ? 800 : 200)}</p>
    <div class="table-scroll" id="ascroll"><table class="htable agrid">${head}<tbody>${rows}</tbody></table></div>
    <div class="legend alt-legend"><span><i class="sw lay-th"></i>${t().altThermal}</span><span><i class="sw lay-cu"></i>${t().altCloud}</span><span><b class="v-ok">●</b><b class="v-warn">●</b><b class="v-bad">●</b> ${t().altColors}</span></div>
  </section>`;
}

function hourDetail(site, h) {
  if (!h) return '';
  const rs = h.reasons || [];
  const list = rs.length
    ? rs.map((r) => `<li><span class="dot st-${r.sev === 2 ? 'no' : 'maybe'}"></span><span>${t().reasons[r.key](r.val, F)}</span></li>`).join('')
    : `<li class="ok"><span class="dot st-${h.state}"></span><span>${h.state === 'night' ? t().state.night : t().noIssues}</span></li>`;
  const a = h.a;
  const st = a ? M.stability(h, site) : null;
  const inv = st && st.inv
    ? `${st.surfaceInv ? t().invSurface + ': ' : ''}${t().invText(m50(st.inv.base), m50(st.inv.top), dec1(st.inv.dT))}`
    : t().invNone;
  const facts = a ? `<dl class="facts">
    <dt>${t().rows.wind}</dt><dd>${degLabel(h.wd, S.lang)} ${F.w(h.ws)}${h.gust != null ? `, ${t().rows.gust.toLowerCase()} ${F.w(h.gust)}${h.gustModel - h.gust >= 0.5 ? ` <span class="dim">(${t().gustModel(F.w(h.gustModel))})</span>` : ''}` : ''}</dd>
    <dt>${S.lang === 'hr' ? '400 m iznad starta' : '400 m above launch'}</dt><dd>${a.lee ? `${degLabel(a.lee.wd, S.lang)} ${F.w(a.lee.ws)}` : '–'}</dd>
    <dt>${t().ttop}</dt><dd>${a.topAgl >= 150 ? `${m50(a.top)} m (${t().aboveLaunch(m50(a.topAgl))})` : t().noThermals}</dd>
    <dt>${t().cbase}</dt><dd>${a.cu ? `${m50(a.base)} m${a.cloudTop ? ` → ${S.lang === 'hr' ? 'vrh oblaka' : 'cloud top'} ${a.open ? '>' : ''}${m50(a.cloudTop)} m` : ''}` : a.topAgl >= 150 ? t().blue : t().noCu}</dd>
    <dt>${t().stab}</dt><dd>${st && st.lapse != null ? `${t().lapse(dec1(st.lapse))}: ${t().stabCls[st.cls]}` : '–'}</dd>
    <dt>${t().inv}</dt><dd>${inv}</dd>
    <dt>${t().zero}</dt><dd>${!st || st.zero == null ? '–' : st.zero <= site.elev + 1 ? t().zeroBelow : `${m50(st.zero)} m`}</dd>
    <dt>${t().rows.temp}</dt><dd>${Math.round(h.T)} °C / ${S.lang === 'hr' ? 'rosište' : 'dew point'} ${h.Td == null ? '–' : Math.round(h.Td)} °C</dd>
  </dl>` : '';
  return `<section class="card"><div class="hour-grid">
    <div class="why"><h2>${t().hourDetailTitle(pad2(h.hour))}</h2><ul>${list}</ul>${facts}</div>
    <details class="sounding"${S.soundOpen ?? matchMedia('(min-width: 900px)').matches ? ' open' : ''}><summary><h2>${t().sounding} · ${t().hourTitle(pad2(h.hour))}</h2><span class="dim">${t().soundingFor}</span></summary>${soundingSvg(site, h, st)}
      <div class="s-legend"><span><i style="border-color:var(--temp)"></i>${t().sLegend.T}</span><span><i style="border-color:var(--sky)"></i>${t().sLegend.Td}</span><span><i style="border-color:var(--accent);border-top-style:dashed"></i>${t().sLegend.parcel}</span>${st && st.inv ? `<span><i class="inv-sw"></i>${t().sLegend.inv}</span>` : ''}</div>
    </details>
  </div></section>`;
}

function soundingSvg(site, h, st) {
  const a = h.a;
  if (!a || !a.levels.length) return '';
  const W = 380, H = 330, L = 40, R = 66, T = 10, B = 26;
  const pw = W - L - R, ph = H - T - B;
  const lv = a.levels;
  const zLo = Math.max(0, Math.floor((site.elev - 300) / 500) * 500);
  const upper = a.cu ? (a.cloudTop || a.base) + 600 : a.top + 1200;
  const zHi = Math.min(Math.ceil(Math.max(site.elev + 1800, upper) / 500) * 500, Math.floor(lv[lv.length - 1].z / 500) * 500);
  const env = [...lv.filter((l) => l.z < site.elev - 5), { z: site.elev, T: h.T, Td: h.Td }, ...lv.filter((l) => l.z > site.elev + 10)];
  const inR = env.filter((p) => p.z >= zLo - 400 && p.z <= zHi + 1200);
  const path = a.path.filter((p) => p.z <= zHi);
  const temps = [...inR.map((p) => p.T), ...inR.map((p) => p.Td).filter((v) => v != null), ...path.map((p) => p.T)];
  const tMin = Math.floor((Math.min(...temps) - 2) / 5) * 5;
  const tMax = Math.ceil((Math.max(...temps) + 2) / 5) * 5;
  const x = (v) => L + ((v - tMin) / (tMax - tMin)) * pw;
  const y = (z) => T + ph - ((z - zLo) / (zHi - zLo)) * ph;
  const f1 = (v) => v.toFixed(1);
  let g = '';
  for (let z = zLo; z <= zHi; z += 500) g += `<line x1="${L}" x2="${L + pw}" y1="${f1(y(z))}" y2="${f1(y(z))}" stroke="var(--line)"/><text x="${L - 4}" y="${f1(y(z) + 3)}" text-anchor="end">${z}</text>`;
  for (let v = tMin; v <= tMax; v += 5) g += `<line x1="${f1(x(v))}" x2="${f1(x(v))}" y1="${T}" y2="${T + ph}" stroke="var(--line)"${v === 0 ? ' stroke-width="2"' : ''}/><text x="${f1(x(v))}" y="${H - 8}" text-anchor="middle"${v === 0 ? ' class="lbl"' : ''}>${v}°</text>`;
  let adi = '';
  for (let v = tMin; v <= tMax + 60; v += 10) adi += `<line x1="${f1(x(v))}" y1="${f1(y(zLo))}" x2="${f1(x(v - 9.8 * (zHi - zLo) / 1000))}" y2="${f1(y(zHi))}" stroke="var(--muted)" stroke-opacity="0.25" stroke-dasharray="2 3"/>`;
  const line = (pts, key) => pts.filter((p) => p[key] != null).map((p) => `${f1(x(p[key]))},${f1(y(p.z))}`).join(' ');
  const ground = `<rect x="${L}" y="${f1(y(site.elev))}" width="${pw}" height="${f1(T + ph - y(site.elev))}" fill="var(--ground)" opacity="0.7"/><text x="${L + 4}" y="${f1(y(site.elev) + 12)}" class="lbl">${t().sLegend.launch} ${Math.round(site.elev)} m</text>`;
  let marks = '';
  if (st && st.inv && st.inv.top > zLo && st.inv.base < zHi) {
    const b = Math.max(st.inv.base, zLo), tp = Math.min(st.inv.top, zHi);
    marks += `<rect x="${L}" y="${f1(y(tp))}" width="${pw}" height="${f1(Math.max(2, y(b) - y(tp)))}" fill="var(--temp)" opacity="0.12"/><text x="${L + pw - 4}" y="${f1(y(tp) + 11)}" text-anchor="end">${t().sLegend.inv}</text>`;
  }
  if (a.cu) {
    const ct = Math.min(a.cloudTop || a.base + 300, zHi);
    marks += `<rect x="${L}" y="${f1(y(ct))}" width="${pw}" height="${f1(Math.max(2, y(a.base) - y(ct)))}" fill="var(--cloud)" opacity="0.35"/>`;
    marks += `<line x1="${L}" x2="${L + pw}" y1="${f1(y(a.base))}" y2="${f1(y(a.base))}" stroke="var(--ink)" stroke-dasharray="5 3"/><text x="${L + 4}" y="${f1(y(a.base) - 4)}" class="lbl">${t().sLegend.base} ${m50(a.base)} m</text>`;
  } else if (a.topAgl >= 150) {
    marks += `<line x1="${L}" x2="${L + pw}" y1="${f1(y(a.top))}" y2="${f1(y(a.top))}" stroke="var(--ink)" stroke-dasharray="5 3"/><text x="${L + 4}" y="${f1(y(a.top) - 4)}" class="lbl">${t().sLegend.top} ${m50(a.top)} m</text>`;
  }
  const winds = lv.filter((l) => l.z >= zLo && l.z <= zHi && l.ws != null).map((l) => {
    const yy = y(l.z), xx = L + pw + 16;
    return `<g transform="translate(${xx} ${f1(yy)})"><g transform="rotate(${Math.round(l.wd + 180)})"><path d="M0-7L5 5 0 2.4-5 5z" fill="var(--ink)"/></g></g><text x="${xx + 10}" y="${f1(yy + 3.5)}">${wNum(l.ws)}</text>`;
  }).join('');
  return `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="${t().sounding}">
    <defs><clipPath id="plot"><rect x="${L}" y="${T}" width="${pw}" height="${ph}"/></clipPath></defs>
    ${g}
    <g clip-path="url(#plot)">${adi}${marks}${ground}
      <polyline points="${line(inR, 'Td')}" fill="none" stroke="var(--sky)" stroke-width="2.2" stroke-linejoin="round"/>
      <polyline points="${line(inR, 'T')}" fill="none" stroke="var(--temp)" stroke-width="2.4" stroke-linejoin="round"/>
      <polyline points="${line(path, 'T')}" fill="none" stroke="var(--accent)" stroke-width="2" stroke-dasharray="6 4"/>
    </g>
    <rect x="${L}" y="${T}" width="${pw}" height="${ph}" fill="none" stroke="var(--line)"/>
    <text x="${L + pw + 8}" y="${T + 8}">${unitLabel()}</text>
    ${winds}
  </svg>`;
}

// Last forecast hour a model has for the open site, e.g. "pet 21 h".
function lastData(m) {
  const hs = S.dt?.parsed[m]?.hours || [];
  for (let i = hs.length - 1; i >= 0; i--) {
    const h = hs[i];
    if (h.T != null && h.ws != null) return `${dayParts(h.time.slice(0, 10)).wd} ${+h.time.slice(11, 13)} h`;
  }
  return '–';
}

function compare(site, date, hours, shown) {
  if (!S.dt || S.dt.siteId !== site.id) {
    // Refused only because the minute is full: it loads by itself when the minute opens (limitOver).
    return `<section class="card"><h2>${t().compare}</h2><p class="hint">${S.dtStatus === 'error' && !shortLimit(S.limit) ? t().compareFail : t().loading}</p></section>`;
  }
  const hrs = hours.map((h) => h.hour);
  const rows = Object.entries(M.MODELS).map(([m, info]) => {
    if (!S.dt.days[m]) return '';
    const day = S.dt.days[m].find((d) => d.date === date);
    const cells = hrs.map((hr) => { const h = day?.hours.find((x) => x.hour === hr); const st = h ? h.state : 'nodata'; return `<span class="st-${st}" title="${pad2(hr)}h ${t().state[st]}"></span>`; }).join('');
    const text = !day || day.summary.state === 'nodata' ? t().until(lastData(m)) : day.summary.window ? windowText(day.summary.window) : t().state[day.summary.state];
    // A seamless model past its fine part: say which model the day really comes from.
    const later = info.fine && day && S.dt.days[m].indexOf(day) >= info.fine ? ` · ${info.then.split(' ')[0]}` : '';
    return `<button type="button" class="cmp-row${m === shown ? ' on' : ''}" data-model="${m}" aria-pressed="${m === shown}"><b>${info.label}</b><span class="cmp-cells">${cells}</span><small class="num">${text}${later}</small></button>`;
  }).join('');
  const scale = `<div class="cmp-row"><span></span><div class="cmp-hours">${hrs.map((h) => `<span>${h % 2 ? '' : pad2(h)}</span>`).join('')}</div><small></small></div>`;
  let al = '';
  if (S.dt.days.aladin_si && S.al) {
    const run = Date.parse(S.al.run);
    al = `<p class="hint" style="margin:10px 0 0">${t().alRun(timeStr(run))}${Date.now() - run > 12 * 3600e3 ? ` · <span class="v-warn">${t().alOld}</span>` : ''}</p>`;
  }
  return `<section class="card"><h2>${t().compare}</h2><p class="hint">${t().compareHint} ${t().compareClick}</p><div class="cmp">${rows}${scale}</div>${al}</section>`;
}

// DHMZ publishes ALADIN only as maps; pick the regional wind map closest to the site.
function aladinMap(site) {
  if (site.lat < 44.6) return 'web_uv10_SPLI_';
  if (site.lon < 15.0 && site.lat < 45.6) return 'web_uv10_SENJ_';
  return 'web_uv10_HRv8_';
}

function links(site) {
  const lat = site.lat.toFixed(4), lon = site.lon.toFixed(4);
  const mb = `${Math.abs(site.lat).toFixed(3)}${site.lat >= 0 ? 'N' : 'S'}${Math.abs(site.lon).toFixed(3)}${site.lon >= 0 ? 'E' : 'W'}`;
  const a = (href, label) => `<a href="${href}" target="_blank" rel="noopener">${label}</a>`;
  return `<nav class="links"><span class="links-lab">${t().linksForecast}</span>
      ${a(`https://www.windy.com/?${lat},${lon},11`, 'Windy')}
      ${a(`https://www.meteoblue.com/${S.lang === 'hr' ? 'hr' : 'en'}/weather/forecast/multimodel/${mb}`, 'meteoblue')}
      ${a(`https://meteo.hr/prognoze.php?section=prognoze_model&amp;param=ala_k&amp;el=${aladinMap(site)}`, 'ALADIN (DHMZ)')}
    </nav>
    <nav class="links"><span class="links-lab">${t().linksNow}</span>
      ${a('https://meteo.hr/naslovnica_radarska-slika.php?tab=radari', t().lRadar)}
      ${a('https://meteo.hr/podaci.php?section=podaci_mjerenja&amp;param=satelit', t().lSat)}
      ${a(`https://map.blitzortung.org/#9/${lat}/${lon}`, t().lLightning)}
      ${a('https://pljusak.com/karta_sve.php', t().lPljusak)}
      ${a('https://www.openaip.net/map', t().lAirspace)}
      ${a('http://amc.crocontrol.hr/', t().lAmc)}
      ${a(`https://thermal.kk7.ch/#${lat},${lon},13`, t().lThermals)}
      ${a(`https://www.openstreetmap.org/?mlat=${lat}&mlon=${lon}#map=14/${lat}/${lon}`, t().map)}
    </nav>${site.src ? `<p class="hint site-src">${t().siteSrc}: ${esc(tr(site.src))}</p>` : ''}`;
}

// ---------- settings dialog ----------
let form = null; // site being edited in the dialog

function settingsHtml() {
  const seg = (name, cur, opts) => `<div class="seg" role="group">${opts.map(([v, l]) => `<button type="button" data-set="${name}" data-val="${v}" aria-pressed="${cur === v}">${l}</button>`).join('')}</div>`;
  const levels = Object.keys(M.PROFILES).map((k) => `<label><input type="radio" name="level" value="${k}" ${S.profile === k ? 'checked' : ''}><span><b>${t().levels[k]}</b><small>${t().levelLimits(M.PROFILES[k], F)}</small></span></label>`).join('');
  const c = M.PROFILES.custom;
  const limits = `<div class="limits"${S.profile === 'custom' ? '' : ' hidden'}>
      <p class="hint" style="margin:0">${t().limHint(unitLabel())}</p>
      <div class="row2">${['wind', 'gust', 'spread', 'air'].map((k) => {
        const ms = S.units === 'ms';
        const val = ms ? toUnit(c[k]).toFixed(1) : Math.round(toUnit(c[k]));
        return `<div class="field"><label for="lim-${k}">${t().lim[k]} (${unitLabel()})</label><input class="input" id="lim-${k}" type="number" inputmode="decimal" min="${ms ? 0.5 : 1}" max="${Math.ceil(toUnit(80))}" step="${ms ? 0.5 : 1}" value="${val}"></div>`;
      }).join('')}</div>
    </div>`;
  const models = Object.entries(M.MODELS).filter(([k]) => !M.MODELS[k].local).map(([k, m]) => `<label><input type="radio" name="model" value="${k}" ${S.model === k ? 'checked' : ''}><span><b>${m.label}</b><small>${modelLong(k)}</small></span></label>`).join('');
  const mine = S.custom.length
    ? `<ul class="site-list">${S.custom.map((s) => `<li><span><b>${esc(s.name)}</b> <small>${Math.round(s.elev)} m · ${dirsText(s.dirs)}</small></span><button type="button" class="btn small" data-act="edit-site" data-id="${esc(s.id)}">${t().edit}</button></li>`).join('')}</ul>`
    : `<p class="hint" style="margin:0">${t().noCustom}</p>`;
  return `<div class="dlg">
    <div class="dlg-head"><h2 id="dlg-title">${t().settingsTitle}</h2><button type="button" class="icon-btn" data-act="close" aria-label="${t().close}">${IC.close}</button></div>
    <div class="field"><span class="lab">${t().lang}</span>${seg('lang', S.lang, [['hr', 'Hrvatski'], ['en', 'English']])}</div>
    <div class="field"><span class="lab">${t().theme}</span>${seg('theme', S.theme, [['auto', t().themes.auto], ['light', t().themes.light], ['dark', t().themes.dark]])}</div>
    <div class="field"><span class="lab">${t().units}</span>${seg('units', S.units, [['kmh', 'km/h'], ['ms', 'm/s'], ['kt', 'kt']])}</div>
    <div class="field"><span class="lab">${t().level}</span><div class="choice">${levels}</div>${limits}</div>
    <div class="field"><span class="lab">${t().modelPick}</span><div class="choice">${models}</div></div>
    <div class="field"><span class="lab">${t().mySites}</span>${mine}<div class="btns"><button type="button" class="btn" data-act="add-site">+ ${t().addSite}</button></div></div>
  </div>`;
}

function siteFormHtml(msg = '', ok = false) {
  const f = form;
  const ring = Object.keys(M.DIR_DEG).map((d) => {
    const deg = M.DIR_DEG[d], rr = d.length === 3 ? 29 : 44;
    const left = 50 + rr * Math.sin((deg * Math.PI) / 180), top = 50 - rr * Math.cos((deg * Math.PI) / 180);
    return `<button type="button" data-dir="${d}" aria-pressed="${f.dirs.includes(d)}" style="left:${left.toFixed(1)}%;top:${top.toFixed(1)}%">${dirLabel(d, S.lang)}</button>`;
  }).join('');
  return `<form class="dlg" id="site-form" novalidate>
    <div class="dlg-head"><h2 id="dlg-title">${f.id ? t().editSite : t().addSite}</h2><button type="button" class="icon-btn" data-act="close" aria-label="${t().close}">${IC.close}</button></div>
    <div class="field"><label for="f-name">${t().fName}</label><input class="input" id="f-name" value="${esc(f.name)}" autocomplete="off"></div>
    <div class="row2">
      <div class="field"><label for="f-lat">${t().fLat}</label><input class="input" id="f-lat" inputmode="decimal" value="${esc(f.lat)}"></div>
      <div class="field"><label for="f-lon">${t().fLon}</label><input class="input" id="f-lon" inputmode="decimal" value="${esc(f.lon)}"></div>
    </div>
    <div class="btns"><button type="button" class="btn small" data-act="geo">${t().myLoc}</button><button type="button" class="btn small" data-act="elev">${t().getElev}</button></div>
    <div class="field"><label for="f-elev">${t().fElev}</label><input class="input" id="f-elev" inputmode="numeric" value="${esc(f.elev)}"></div>
    <div class="field"><span class="lab">${t().fDirs}</span><div class="compass">${ring}<span class="c-mid"></span></div></div>
    <div class="field"><label for="f-note">${t().fNote}</label><input class="input" id="f-note" value="${esc(f.note || '')}" autocomplete="off"></div>
    ${msg ? `<p class="${ok ? 'ok-msg' : 'err-msg'}" role="status">${msg}</p>` : ''}
    <div class="btns">
      <button type="submit" class="btn primary">${t().save}</button>
      <button type="button" class="btn" data-act="settings">${t().cancel}</button>
      ${f.id ? `<button type="button" class="btn danger" data-act="del-site">${t().del}</button>` : ''}
    </div>
  </form>`;
}

function readForm() {
  const num = (id) => parseFloat(String($('#' + id).value).replace(',', '.'));
  form.name = $('#f-name').value.trim();
  form.lat = num('f-lat'); form.lon = num('f-lon'); form.elev = num('f-elev');
  form.note = $('#f-note').value.trim();
}

function openSettings() {
  form = null;
  const d = $('#dlg');
  d.innerHTML = settingsHtml();
  if (!d.open) d.showModal();
}
function openForm(site) {
  form = site ? { ...site, dirs: [...(site.dirs || [])] } : { id: null, name: '', lat: null, lon: null, elev: null, dirs: [], note: '' };
  const d = $('#dlg');
  d.innerHTML = siteFormHtml();
  if (!d.open) d.showModal();
}
function rerenderForm(msg, ok) {
  readForm();
  $('#dlg').innerHTML = siteFormHtml(msg, ok);
}
async function lookupElev() {
  if (!isFinite(form.lat) || !isFinite(form.lon)) return rerenderForm(t().vCoord);
  try {
    const r = await fetch(`https://api.open-meteo.com/v1/elevation?latitude=${form.lat}&longitude=${form.lon}`);
    const j = await r.json();
    form.elev = Math.round(j.elevation[0]);
    if (form) $('#dlg').innerHTML = siteFormHtml();
  } catch (err) { rerenderForm(t().elevFail); }
}

// ---------- events ----------
function reanalyze() {
  analyzeOv();
  analyzeDt(currentSite());
  ensMemo = null;
}

function setPref(k, v) {
  S[k] = v; store.set(k, v);
  if (k === 'profile') reanalyze();
  if (k === 'model') {
    S.dmodel = null;
    if (S.ovWait && S.ovWait !== v) { S.ovWait = null; if (S.ovStatus === 'wait') S.ovStatus = S.ov ? 'ok' : 'idle'; }
    // A site page already has every model (the comparison), so switching there costs nothing.
    // The list and the map get the new model for all sites when they are opened (onRoute).
    const r = route(), site = r.view === 'site' && currentSite(r);
    if (!(site && S.dt && S.dt.siteId === site.id && S.dt.days[v])) loadOverview();
  }
  render();
  if ($('#dlg').open && !form && !S.shareOpen) $('#dlg').innerHTML = settingsHtml();
}

document.addEventListener('click', (e) => {
  const b = e.target.closest('button, [data-act]');
  if (b) handleClick(b);
});

async function handleClick(b) {
  if (b.dataset.lang) return setPref('lang', b.dataset.lang);
  if (b.dataset.set) return setPref(b.dataset.set, b.dataset.val);
  if (b.dataset.hour) { S.hour = +b.dataset.hour; return render(); }
  if (b.dataset.bestday) { S.bestDay = b.dataset.bestday; return render(); }
  if (b.dataset.mapday) { S.mapDay = b.dataset.mapday; S.mapHour = 'day'; return render(); }
  if (b.dataset.maplayer) { S.mapOpts[b.dataset.maplayer] = !S.mapOpts[b.dataset.maplayer]; store.set('mapOpts', S.mapOpts); return render(); }
  if (b.dataset.mapbase) { S.mapOpts.base = b.dataset.mapbase; store.set('mapOpts', S.mapOpts); return render(); }
  if (b.dataset.model !== undefined) {
    S.dmodel = b.dataset.model || null;
    S.hour = null;
    render();
    $('#model-bar')?.scrollIntoView({ block: 'start', behavior: 'smooth' });
    return;
  }
  if (b.dataset.dir) {
    const d = b.dataset.dir;
    form.dirs = form.dirs.includes(d) ? form.dirs.filter((x) => x !== d) : [...form.dirs, d];
    b.setAttribute('aria-pressed', form.dirs.includes(d));
    return;
  }
  const act = b.dataset.act;
  if (!act) return;
  S.shareOpen = act.startsWith('share');
  if (act === 'refresh') {
    S.wind = null;
    loadOverview(true);
    loadAladin();
    loadObs(); loadClub();
    const s = currentSite();
    if (s) { loadDetail(s, true); loadEnsemble(s, true); loadGround(s, true); }
  } else if (act === 'settings') openSettings();
  else if (act === 'install' && installEvt) {
    const evt = installEvt;
    installEvt = null;
    evt.prompt();
    try { await evt.userChoice; } catch (err) { /* dismissed */ }
    render();
  } else if (act === 'best-all') { S.bestAll = !S.bestAll; render(); }
  else if (act === 'table-all') { S.tableAll = !S.tableAll; store.set('tableAll', S.tableAll); render(); }
  else if (act === 'kpi-help') { S.kpiHelp = S.kpiHelp === b.dataset.k ? null : b.dataset.k; render(); }
  else if (act === 'air-all') { S.mapOpts.airAll = !S.mapOpts.airAll; store.set('mapOpts', S.mapOpts); render(); }
  else if (act === 'wind-anim') { S.mapOpts.windAnim = !windAnimOn(); store.set('mapOpts', S.mapOpts); render(); }
  else if (act === 'limit-hide') { S.limitHidden = true; render(); }
  else if (act === 'install-how') openInstallHelp();
  else if (act === 'install-hide') { store.set('installHide', Date.now() + 30 * 24 * 3600e3); render(); }
  else if (act === 'share') openShare({ url: APP_URL, title: t().share, hint: t().shareText, text: t().shareMsg, qr: true });
  else if (act === 'nav') {
    const s = b.dataset.id ? allSites().find((x) => x.id === b.dataset.id) : currentSite();
    if (s) openNav(s);
  } else if (act === 'nav-copy') {
    const s = S.navSite;
    try { await navigator.clipboard.writeText(`${s.lat.toFixed(5)}, ${s.lon.toFixed(5)}`); openNav(null, t().navCopied, true); }
    catch (err) {
      openNav(null, t().copyFail, false);
      const r = document.createRange(); r.selectNodeContents($('#nav-coords'));
      const sel = getSelection(); sel.removeAllRanges(); sel.addRange(r);
    }
  } else if (act === 'share-site') {
    const s = currentSite(), r = route();
    if (s) openShare({ url: APP_URL + hrefFor(s, shownDay(s, r.day).date), title: t().shareForecast, hint: t().shareForecastText, text: `${s.name} · Termika`, qr: false });
  } else if (act === 'share-send') {
    const c = S.shareCtx;
    try { await navigator.share({ title: 'Termika', text: c.text, url: c.url }); } catch (err) { /* closed */ }
  } else if (act === 'share-copy') {
    try { await navigator.clipboard.writeText(S.shareCtx.url); openShare(null, t().copied, true); }
    catch (err) {
      openShare(null, t().copyFail, false);
      const r = document.createRange(); r.selectNodeContents($('#share-url'));
      const sel = getSelection(); sel.removeAllRanges(); sel.addRange(r);
    }
  } else if (act === 'close') { $('#dlg').close(); form = null; }
  else if (act === 'fav') {
    const id = route().site;
    if (!id) return;
    S.favs = S.favs.includes(id) ? S.favs.filter((x) => x !== id) : [...S.favs, id];
    store.set('favs', S.favs); render();
  } else if (act === 'add-site') openForm(null);
  else if (act === 'add-site-at') {
    const elev = b.dataset.elev != null ? +b.dataset.elev : null;
    openForm({ id: null, name: '', lat: +b.dataset.lat, lon: +b.dataset.lon, elev, dirs: [], note: '' });
    if (elev == null) lookupElev();
  } else if (act === 'edit-site') openForm(S.custom.find((s) => s.id === b.dataset.id));
  else if (act === 'del-site') {
    S.custom = S.custom.filter((s) => s.id !== form.id);
    S.favs = S.favs.filter((x) => x !== form.id);
    store.set('custom', S.custom); store.set('favs', S.favs);
    if (route().site === form.id) location.hash = '';
    openSettings(); loadOverview();
  } else if (act === 'geo') {
    readForm();
    if (!navigator.geolocation) return rerenderForm(t().locFail);
    navigator.geolocation.getCurrentPosition(
      (pos) => { $('#f-lat').value = pos.coords.latitude.toFixed(4); $('#f-lon').value = pos.coords.longitude.toFixed(4); rerenderForm(''); },
      () => rerenderForm(t().locFail),
      { enableHighAccuracy: true, timeout: 10000 },
    );
  } else if (act === 'elev') {
    readForm();
    lookupElev();
  }
}

document.addEventListener('toggle', (e) => {
  if (e.target.matches && e.target.matches('details.sounding')) S.soundOpen = e.target.open;
}, true);

document.addEventListener('change', (e) => {
  const el = e.target;
  if (el.name === 'level') {
    setPref('profile', el.value);
    const box = $('.limits');
    if (box) box.hidden = el.value !== 'custom';
  }
  if (el.name === 'model') setPref('model', el.value);
  if (el.id === 'map-hour') {
    S.mapHour = el.value === 'day' || el.value === 'now' ? el.value : +el.value;
    if (el.value === 'now') S.mapDay = null;
    render();
  }
  if (el.id === 'map-wlevel') { S.mapOpts.windLevel = el.value; store.set('mapOpts', S.mapOpts); render(); }
  if (el.id && el.id.startsWith('lim-')) {
    // Inputs are in the chosen unit; limits are kept in km/h. Only the edited field is
    // converted back, so the others don't drift through rounding.
    const k = el.id.slice(4);
    const kmh = fromUnit(parseFloat(String(el.value).replace(',', '.')));
    const v = { ...M.PROFILES.custom };
    if (Number.isFinite(kmh) && kmh >= 1 && kmh <= 80) v[k] = Math.round(kmh * 10) / 10;
    S.limits = v; store.set('limits', v);
    M.PROFILES.custom = v;
    const sm = $('input[name=level][value=custom]')?.closest('label')?.querySelector('small');
    if (sm) sm.textContent = t().levelLimits(v, F);
    reanalyze();
    render();
  }
});

document.addEventListener('submit', (e) => {
  if (e.target.id !== 'site-form') return;
  e.preventDefault();
  readForm();
  const f = form;
  if (!f.name) return rerenderForm(t().vName);
  if (!isFinite(f.lat) || !isFinite(f.lon) || Math.abs(f.lat) > 90 || Math.abs(f.lon) > 180) return rerenderForm(t().vCoord);
  if (!isFinite(f.elev) || f.elev < -50 || f.elev > 6000) return rerenderForm(t().vElev);
  if (!f.dirs.length) return rerenderForm(t().vDirs);
  const site = { id: f.id || 'c-' + Date.now().toString(36), name: f.name, lat: f.lat, lon: f.lon, elev: Math.round(f.elev), dirs: f.dirs, note: f.note };
  S.custom = f.id ? S.custom.map((s) => (s.id === f.id ? site : s)) : [...S.custom, site];
  store.set('custom', S.custom);
  openSettings();
  loadOverview();
});

$('#dlg').addEventListener('close', () => { form = null; S.shareOpen = false; });

// ---------- visit counter ----------
// One small ping per page view to Termika's own worker, so the author can see roughly how many people use
// Termika. No cookies and nothing stored on the phone. The worker sees the IP address, as any server does,
// but doesn't store it (worker/src/stats.js says what it does with it). Nothing is sent when the browser
// asks sites not to track (Do Not Track, Global Privacy Control), nor from anywhere but termika-hr.github.io.
const HIT_URL = 'https://termika-obs.termika.workers.dev/hit';
let lastView = null, refSent = false;
function countView(r) {
  if (location.origin !== new URL(APP_URL).origin || !navigator.sendBeacon) return;
  if (navigator.doNotTrack === '1' || window.doNotTrack === '1' || navigator.globalPrivacyControl === true) return;
  const v = r.point ? 'point' : r.view;
  const s = v === 'site' ? findSite(r.site) : null;
  const site = !s ? '' : s.custom ? 'custom' : s.id; // a pilot's own site counts only as "own site"
  if (v + '|' + site === lastView) return; // the same page again (another day of the same launch)
  lastView = v + '|' + site;
  let ref = '';
  if (!refSent) { // where the visitor came from: only the site's host name, once per visit
    refSent = true;
    try { const h = document.referrer ? new URL(document.referrer).hostname : ''; if (h !== location.hostname) ref = h; } catch (e) { /* none */ }
  }
  try { navigator.sendBeacon(HIT_URL, JSON.stringify({ v, s: site, l: S.lang, m: isStandalone() ? 'app' : 'web', r: ref })); } catch (e) { /* not counted */ }
}

// ---------- render ----------
function applyTheme() {
  const root = document.documentElement;
  if (S.theme === 'light' || S.theme === 'dark') root.dataset.theme = S.theme;
  else delete root.dataset.theme;
}

function render() {
  document.documentElement.lang = S.lang;
  applyTheme();
  const r = route();
  const keep = {};
  for (const id of ['hscroll', 'ascroll']) { const el = $('#' + id); if (el) keep[id] = el.scrollLeft; }
  let body, title = 'Termika';
  if (r.view === 'map') { body = mapView(); title = `${t().viewMap} · Termika`; }
  else if (r.view === 'site') {
    const site = currentSite(r);
    body = site ? detailView(site, r.day) : r.point ? pointPending(r) : siteUnknown();
    if (site) title = `${site.name} · Termika`;
  } else body = overview();
  $('#app').innerHTML = header(r) + body + footer();
  document.title = title;
  for (const id of ['hscroll', 'ascroll']) {
    const sc = $('#' + id);
    if (!sc) continue;
    if (keep[id] != null && S.keepScroll) sc.scrollLeft = keep[id];
    else { const cell = sc.querySelector('th.sel'); if (cell) sc.scrollLeft = Math.max(0, cell.offsetLeft - sc.clientWidth / 2); }
  }
  S.keepScroll = true;
  if (r.view === 'map') { const slot = $('#map-slot'); if (slot) showMap(slot, mapData()); }
}

function onRoute() {
  S.hour = null; S.keepScroll = false;
  const r = route();
  countView(r);
  const sid = r.point ? 'pt:' + r.point.key : r.site || null;
  if (sid !== S.lastSite) { S.dmodel = null; S.lastSite = sid; }
  if (r.view === 'map') S.mapDay = r.day || S.mapDay;
  if (r.view === 'site') {
    window.scrollTo(0, 0);
    if (r.point && typeof S.points[r.point.key] !== 'number') {
      render();
      if (S.points[r.point.key] !== 'error') ensurePoint(r.point);
      return;
    }
  }
  render();
  const site = r.view === 'site' && currentSite(r);
  if (site) { loadDetail(site); loadEnsemble(site); loadGround(site); }
  else if (S.ov && S.ov.model !== S.model && S.ovStatus !== 'loading' && S.ovStatus !== 'wait') loadOverview();
}

// Termika runs only in its own window. Inside a frame on another site, a page laid over it could
// trick a pilot into changing the level or the limits, or pass Termika off as its own. GitHub
// Pages can't send the header that forbids framing, so this check stands in for it.
function framed() { try { return window.top !== window.self; } catch (e) { return true; } }

if (framed()) {
  document.documentElement.lang = S.lang;
  $('#app').innerHTML = `<p class="boot">${t().framed}</p><p><a class="btn primary" href="${APP_URL}" target="_blank" rel="noopener">${t().framedOpen}</a></p>`;
} else {
  window.addEventListener('hashchange', onRoute);
  onRoute();
  loadOverview();
  loadAladin();
  loadObs();
  loadClub();
  setInterval(() => {
    if (document.visibilityState !== 'visible') return;
    if (S.ov && S.ov.model === S.model && !S.limit && Date.now() - S.ov.at > (S.ov.prep ? PREP_CHECK : TTL)) loadOverview();
    if (!S.obsAt || Date.now() - S.obsAt > 10 * 60 * 1000) loadObs();
    if (!S.clubAt || Date.now() - S.clubAt > 5 * 60 * 1000) loadClub();
  }, 60 * 1000);

  window.addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); installEvt = e; render(); });
  window.addEventListener('appinstalled', () => { installEvt = null; render(); });

  if ('serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname === 'localhost')) {
    navigator.serviceWorker.register('sw.js').catch(() => {});
  }
}
