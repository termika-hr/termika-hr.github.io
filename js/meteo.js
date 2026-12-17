// Termika — fetching Open-Meteo data, sounding physics and flyability rules.

export const LEVELS = [1000, 975, 950, 925, 900, 850, 800, 700, 600, 500];
const LEVEL_VARS = ['temperature', 'relative_humidity', 'wind_speed', 'wind_direction', 'geopotential_height'];
const SURFACE_VARS = [
  'temperature_2m', 'dew_point_2m', 'wind_speed_10m', 'wind_direction_10m', 'wind_gusts_10m',
  'cape', 'shortwave_radiation', 'cloud_cover', 'cloud_cover_low',
  'precipitation', 'precipitation_probability', 'weather_code', 'visibility',
  'snowfall', 'snow_depth',
];

// Ordered from finest to coarsest grid. `days` = how far ahead the model reaches. `fine` / `then`:
// a seamless model that runs at `res` for about `fine` days and then continues with `then`.
// DHMZ's ALADIN-HR has no open data feed, so it is only linked (see app.js). ČHMÚ (Czech) runs the
// same ALADIN model at 2.3 km over Central Europe, all of Croatia included; Open-Meteo continues
// it with ECMWF after about 72 h. Its CAPE is defined differently (2-3 times what its own profile
// gives, even at night), so Termika computes CAPE from the profile for it (`ownCape`).
// HARMONIE-AROME and ARPEGE come from the same code family (ACCORD / Météo-France) as ALADIN.
// Gusts, checked on archived forecasts against the mountain stations Lisca, Slavnik and Sviščaki (ARSO),
// April to June 2026:
// `gustPast`: the gust is the strongest of the hour before its label. HARMONIE, UKMO and GFS give the
//   gust at the label itself; ECMWF 25 km comes every 3 hours and shows neither clearly.
// `gustSun`: in sunshine the model puts gusts too far above the mean wind (over 15 km/h in 69 % of sunny
//   hours with ALADIN-CE, 62 % with ICON, measured 33 %), so that difference is multiplied by this. At
//   0.75 all three still show a little more than was measured. ARPEGE and ECMWF would then show less
//   than measured, HARMONIE and UKMO much less, and GFS shows far too little as it is.
// `lacks`: columns and pressure levels (hPa) that are always empty for this model at Open-Meteo. A download
//   of one model leaves them out (hourlyVars), because an empty column counts toward the limits like any other.
//   Keep each model on one line: tools/overview.py reads the names and `lacks` from here.
export const MODELS = {
  italia_meteo_arpae_icon_2i: { label: 'ICON-2I', org: 'ItaliaMeteo', res: '2.2 km', days: 3, gustPast: true, gustSun: 0.75, lacks: ['precipitation_probability', 'visibility', 975, 950, 900, 800, 600] },
  chmi_aladin_seamless: { label: 'ALADIN-CE', org: 'ČHMÚ', res: '2.3 km', days: 7, fine: 3, then: 'ECMWF 9 km', ownCape: true, gustPast: true, gustSun: 0.75, lacks: [975, 900] },
  // Not on Open-Meteo: read from data/aladin-si.json, made by tools/aladin_si.py from ARSO's GRIB files.
  aladin_si: { label: 'ALADIN-SI', org: 'ARSO', res: '4.4 km', days: 3, local: true },
  icon_seamless: { label: 'ICON', org: 'DWD', res: '2–7 km', days: 7, gustPast: true, gustSun: 0.75, lacks: ['visibility'] },
  knmi_harmonie_arome_europe: { label: 'HARMONIE', org: 'KNMI HARMONIE-AROME', res: '5.5 km', days: 3, lacks: ['cape', 'precipitation_probability', 975, 950, 900, 800, 600] },
  meteofrance_arpege_europe: { label: 'ARPEGE', org: 'Météo-France', res: '11 km', days: 4, gustPast: true, lacks: ['precipitation_probability', 'visibility', 'snow_depth', 975] },
  ukmo_seamless: { label: 'UKMO', org: 'UK Met Office', res: '10 km', days: 7, lacks: ['snow_depth'] },
  ecmwf_ifs025: { label: 'ECMWF', org: 'ECMWF IFS', res: '25 km', days: 7, lacks: ['visibility', 975, 950, 900, 800] },
  gfs_seamless: { label: 'GFS', org: 'NOAA', res: '13–25 km', days: 7 },
};

// Limits per pilot level. Wind in km/h. `custom` is replaced by the user's own limits (Settings).
// `snowNoGo`: snow lying on the launch rules the hour out (for the others it's a caution).
// `thermal`: thermals from this strength (m/s) are a caution.
export const PROFILES = {
  student: { wind: 15, gust: 25, spread: 15, air: 25, snowNoGo: true, thermal: 2 },
  pilot: { wind: 22, gust: 32, spread: 18, air: 35 },
  custom: { wind: 18, gust: 28, spread: 15, air: 30 },
};

// Models fetched from Open-Meteo (all except locally prepared ones).
export const OM_MODELS = () => Object.keys(MODELS).filter((k) => !MODELS[k].local);

export const DIR_DEG = {
  N: 0, NNE: 22.5, NE: 45, ENE: 67.5, E: 90, ESE: 112.5, SE: 135, SSE: 157.5,
  S: 180, SSW: 202.5, SW: 225, WSW: 247.5, W: 270, WNW: 292.5, NW: 315, NNW: 337.5,
};

// The columns to ask for: all of them, or for a single model only those it has.
export function hourlyVars(model = null) {
  const lacks = MODELS[model]?.lacks || [];
  const v = SURFACE_VARS.filter((k) => !lacks.includes(k));
  for (const l of LEVELS) if (!lacks.includes(l)) for (const k of LEVEL_VARS) v.push(`${k}_${l}hPa`);
  return v;
}

export function forecastUrl(sites, models) {
  const p = new URLSearchParams({
    latitude: sites.map((s) => s.lat.toFixed(4)).join(','),
    longitude: sites.map((s) => s.lon.toFixed(4)).join(','),
    elevation: sites.map((s) => Math.round(s.elev)).join(','),
    hourly: hourlyVars(models.length === 1 ? models[0] : null).join(','),
    daily: 'sunrise,sunset',
    models: models.join(','),
    forecast_days: '7',
    timezone: 'auto',
    wind_speed_unit: 'kmh',
  });
  return 'https://api.open-meteo.com/v1/forecast?' + p.toString();
}

export async function fetchForecast(sites, models, signal) {
  const res = await fetch(forecastUrl(sites, models), { signal });
  if (!res.ok) throw await apiError(res);
  const json = await res.json();
  return Array.isArray(json) ? json : [json];
}

// ---------- physics helpers ----------

const G = 9.81, CP = 1005, RD = 287, LV = 2.5e6, EPS = 0.622;

function satVap(tc) { return 6.112 * Math.exp((17.67 * tc) / (tc + 243.5)); } // hPa

export function dewPoint(tc, rh) {
  if (tc == null || rh == null) return null;
  const r = Math.min(100, Math.max(1, rh));
  const a = 17.62, b = 243.12;
  const g = Math.log(r / 100) + (a * tc) / (b + tc);
  return (b * g) / (a - g);
}

function moistLapse(tc, p) { // K per metre
  const t = tc + 273.15;
  const e = satVap(tc);
  const rs = (EPS * e) / Math.max(1, p - e);
  return (G * (1 + (LV * rs) / (RD * t))) / (CP + (LV * LV * rs * EPS) / (RD * t * t));
}

function toUV(ws, wd) {
  const r = (wd * Math.PI) / 180;
  return [-ws * Math.sin(r), -ws * Math.cos(r)];
}
function fromUV(u, v) {
  return { ws: Math.hypot(u, v), wd: ((Math.atan2(-u, -v) * 180) / Math.PI + 360) % 360 };
}

export function angDiff(a, b) {
  const d = Math.abs(a - b) % 360;
  return d > 180 ? 360 - d : d;
}

// Degrees between the wind direction and the nearest direction the launch accepts.
export function offAngle(wd, dirs) {
  if (!dirs || !dirs.length) return 0;
  let best = 360;
  for (const d of dirs) {
    const deg = DIR_DEG[d];
    if (deg != null) best = Math.min(best, angDiff(wd, deg));
  }
  return best;
}

// How the wind direction suits a launch: 0 good, 1 caution, 2 crosswind, 3 from behind.
// Launches with club data list their good (dirs) and marginal (dirsWarn) 22.5° sectors, coloured
// exactly as the clubs do; elsewhere up to 22.5° from a listed direction is good and up to 45° caution.
export function dirClass(wd, site) {
  if (wd == null || !site.dirs || !site.dirs.length) return 0;
  const off = offAngle(wd, site.dirs);
  if (off > 112.5) return 3;
  if (site.dirsWarn) {
    if (off <= 11.25) return 0;
    return site.dirsWarn.length && offAngle(wd, site.dirsWarn) <= 11.25 ? 1 : 2;
  }
  return off > 45 ? 2 : off > 22.5 ? 1 : 0;
}

// The launch-wind direction problem for one hour, or null: [severity, reason key].
// Under 2 km/h it is calm and the direction doesn't count. In light wind (2-5 km/h) a crosswind is
// a caution and a tailwind rules the hour out from 3 km/h; from 5 km/h the full rules apply
// (a slightly off-angle wind is a caution only from 5 km/h).
export function dirIssue(ws, wd, site) {
  if (ws == null || ws < 2 || !site.dirs || !site.dirs.length) return null;
  const dc = dirClass(wd, site);
  if (dc === 3) return ws >= 3 ? [2, 'tail'] : [1, 'tailLight'];
  if (dc === 2) return ws >= 5 ? [2, 'cross'] : [1, 'crossLight'];
  if (dc === 1) return ws >= 5 ? [1, 'crossEdge'] : null; // slightly off-angle light wind is no problem
  return null;
}

// Sun azimuth (degrees from north, clockwise) at a moment in UTC milliseconds; NOAA approximation.
export function sunAzimuth(lat, lon, ms) {
  const d = new Date(ms);
  const doy = (Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()) - Date.UTC(d.getUTCFullYear(), 0, 0)) / 864e5;
  const hr = d.getUTCHours() + d.getUTCMinutes() / 60;
  const g = ((2 * Math.PI) / 365) * (doy - 1 + (hr - 12) / 24);
  const decl = 0.006918 - 0.399912 * Math.cos(g) + 0.070257 * Math.sin(g) - 0.006758 * Math.cos(2 * g)
    + 0.000907 * Math.sin(2 * g) - 0.002697 * Math.cos(3 * g) + 0.00148 * Math.sin(3 * g);
  const eqt = 229.18 * (0.000075 + 0.001868 * Math.cos(g) - 0.032077 * Math.sin(g) - 0.014615 * Math.cos(2 * g) - 0.040849 * Math.sin(2 * g));
  const ha = (((hr * 60 + eqt + 4 * lon) / 4 - 180) * Math.PI) / 180;
  const la = (lat * Math.PI) / 180;
  const az = Math.atan2(Math.sin(ha), Math.cos(ha) * Math.sin(la) - Math.tan(decl) * Math.cos(la));
  return ((az * 180) / Math.PI + 180 + 360) % 360;
}

function interp(points, key, z) {
  if (!points.length) return null;
  if (z <= points[0].z) return points[0][key];
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1], b = points[i];
    if (z <= b.z) {
      if (a[key] == null || b[key] == null) return a[key] ?? b[key];
      const t = (z - a.z) / (b.z - a.z || 1);
      return a[key] + t * (b[key] - a[key]);
    }
  }
  return null; // above the top of the profile
}

function windAt(levels, z) {
  const L = levels.filter((l) => l.ws != null && l.wd != null);
  if (!L.length) return null;
  if (z <= L[0].z) return { ws: L[0].ws, wd: L[0].wd };
  const last = L[L.length - 1];
  if (z >= last.z) return { ws: last.ws, wd: last.wd };
  for (let i = 1; i < L.length; i++) {
    const a = L[i - 1], b = L[i];
    if (z <= b.z) {
      const t = (z - a.z) / (b.z - a.z || 1);
      const [ua, va] = toUV(a.ws, a.wd), [ub, vb] = toUV(b.ws, b.wd);
      return fromUV(ua + t * (ub - ua), va + t * (vb - va));
    }
  }
  return null;
}

function pressureAt(levels, z) {
  const L = levels.filter((l) => l.z != null);
  if (L.length < 2) return 1013 * Math.exp(-z / 8400);
  let a = L[0], b = L[1];
  for (let i = 1; i < L.length; i++) {
    a = L[i - 1]; b = L[i];
    if (z <= b.z) break;
  }
  const t = (z - a.z) / (b.z - a.z || 1);
  return Math.exp(Math.log(a.p) + t * (Math.log(b.p) - Math.log(a.p)));
}

// CAPE (J/kg) of a parcel lifted from height z0 with the 2 m temperature and dew point, up to
// the top of the profile (500 hPa). Used for models whose own CAPE isn't comparable with the rest.
export function parcelCape(h, z0) {
  if (h.T == null || h.Td == null) return null;
  const above = h.levels.filter((l) => l.z > z0 + 10);
  if (above.length < 3) return null;
  const prof = [{ z: z0, T: h.T }, ...above];
  const topZ = prof[prof.length - 1].z;
  const base = z0 + 125 * Math.max(0, h.T - h.Td);
  const dz = 25;
  let z = z0, tp = h.T, cape = 0;
  while (z + dz <= topZ) {
    const zn = z + dz;
    if (zn <= base) tp -= 0.0098 * dz;
    else tp -= moistLapse(tp, pressureAt(h.levels, zn)) * dz;
    z = zn;
    const te = interp(prof, 'T', z);
    if (te == null) break;
    if (z > base && tp > te) cape += (G * (tp - te) * dz) / (te + 273.15);
  }
  return Math.round(cape);
}

// ---------- parsing ----------

// Turns one location of an Open-Meteo response into per-hour records for one model.
// Forecast data is checked here, where it enters the app: a number must be a number and a time must look
// like a time, so no text or HTML can reach the page through it. Missing values (undefined, null) stay as
// they are; anything else counts as missing.
const TIME_RE = /^\d{4}-\d\d-\d\dT\d\d:\d\d$/, DATE_RE = /^\d{4}-\d\d-\d\d$/;
const num = (v) => (v == null || Number.isFinite(v) ? v : null);
const time = (v) => (v == null || TIME_RE.test(v) ? v : null);

// Open-Meteo labels a whole response with the UTC offset in force when it was asked. In the week before
// the clocks change, every hour after the change therefore carries a label that is an hour off (checked
// 2026-12-12 on archived weeks of March and October). labelFix returns a function that turns a label into
// the true local time, or null when the labels are right, which is nearly always.
const zones = new Map();
function zoneOffset(tz, ms) { // seconds ahead of UTC in this time zone at that moment
  if (!zones.has(tz)) {
    zones.set(tz, new Intl.DateTimeFormat('en-GB', {
      timeZone: tz, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric',
    }));
  }
  const p = {};
  for (const x of zones.get(tz).formatToParts(new Date(ms))) p[x.type] = +x.value;
  return Math.round((Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute) - ms) / 60000) * 60;
}
function labelFix(loc) {
  const off = loc.utc_offset_seconds, tz = loc.timezone;
  const labels = ((loc.hourly || {}).time || []).filter((x) => typeof x === 'string' && TIME_RE.test(x));
  if (!Number.isFinite(off) || typeof tz !== 'string' || !labels.length) return null;
  const utc = (at) => Date.parse(at + 'Z') - off * 1000;
  try {
    if ([labels[0], labels[labels.length - 1]].every((at) => zoneOffset(tz, utc(at)) === off)) return null;
    return (at) => {
      if (at == null || !TIME_RE.test(at)) return at;
      const ms = utc(at);
      return new Date(ms + zoneOffset(tz, ms) * 1000).toISOString().slice(0, 16);
    };
  } catch (e) { return null; } // a time zone this browser doesn't know
}

// From this much sunshine (W/m², mean of the hour) the models' gusts are scaled down (gustSun in MODELS).
const GUST_SUN_FROM = 450;

export function parseLocation(loc, model) {
  const h = loc.hourly;
  const info = MODELS[model] || {};
  const fix = labelFix(loc) || ((at) => at);
  // With several models in one request, every column name ends in _<model>.
  const suf = 'temperature_2m' in h ? '' : '_' + model;
  const col = (k) => (Array.isArray(h[k + suf]) ? h[k + suf].map(num) : []);
  const cols = {};
  for (const k of SURFACE_VARS) cols[k] = col(k);
  const lv = {};
  for (const l of LEVELS) for (const k of LEVEL_VARS) lv[`${k}_${l}`] = col(`${k}_${l}hPa`);

  const hours = h.time.map((at, i) => {
    if (typeof at !== 'string' || !TIME_RE.test(at)) return null;
    const levels = [];
    for (const l of LEVELS) {
      const z = lv[`geopotential_height_${l}`][i], t = lv[`temperature_${l}`][i];
      if (z == null || t == null) continue;
      levels.push({
        p: l, z, T: t,
        Td: dewPoint(t, lv[`relative_humidity_${l}`][i]),
        ws: lv[`wind_speed_${l}`][i], wd: lv[`wind_direction_${l}`][i],
      });
    }
    levels.sort((a, b) => a.z - b.z);
    // Open-Meteo's sunshine is the mean of the preceding hour, so the hour from this label on is in the
    // next record. The same goes for the gusts of most models.
    const next = (c) => c[i + 1] ?? c[i];
    const sun = next(cols.shortwave_radiation);
    const rec = {
      time: fix(at), utc: loc.utc_offset_seconds != null ? Date.parse(at + 'Z') - loc.utc_offset_seconds * 1000 : Date.parse(at),
      T: cols.temperature_2m[i], Td: cols.dew_point_2m[i],
      ws: cols.wind_speed_10m[i], wd: cols.wind_direction_10m[i],
      gust: info.gustPast ? next(cols.wind_gusts_10m) : cols.wind_gusts_10m[i],
      gustK: info.gustSun && sun >= GUST_SUN_FROM ? info.gustSun : 1,
      cape: cols.cape[i], sw: cols.shortwave_radiation[i],
      cc: cols.cloud_cover[i], ccl: cols.cloud_cover_low[i],
      pr: cols.precipitation[i], pp: cols.precipitation_probability[i],
      code: cols.weather_code[i], vis: cols.visibility[i],
      sf: cols.snowfall[i], sd: cols.snow_depth[i],
      levels,
    };
    if (info.ownCape) rec.cape = parcelCape(rec, num(loc.elevation) ?? levels[0]?.z ?? 0);
    return rec;
  }).filter(Boolean);
  const d = loc.daily || {};
  return {
    hours,
    days: (d.time || []).map((date, i) => ({
      date,
      sunrise: fix(time((d['sunrise' + suf] || d.sunrise || [])[i])),
      sunset: fix(time((d['sunset' + suf] || d.sunset || [])[i])),
    })).filter((x) => DATE_RE.test(x.date)),
  };
}

// ---------- analysis ----------

// How far above the launch the wind aloft counts: up to the top of thermals a pilot can use, and without
// them REACH m above the launch (slope lift). Until 2026-12 it was always at least 800 m, which ruled out
// calm winter days because of wind nobody could climb into. On launches marked `windy` (sites.js), where
// the models give far too little wind, it stays at 800 m.
const REACH = 200, REACH_WINDY = 800;

// Builds the sounding above the launch and lifts a surface parcel through it.
export function analyzeHour(h, site) {
  if (h.T == null || h.ws == null) return null;
  const elev = site.elev;
  const above = h.levels.filter((l) => l.z > elev + 10);
  const prof = [{ z: elev, T: h.T, Td: h.Td }, ...above];
  const topZ = prof[prof.length - 1].z;
  const spread = h.Td == null ? 99 : Math.max(0, h.T - h.Td);
  const base = elev + 125 * spread; // cumulus base, metres above sea level

  const dz = 20;
  let z = elev, tp = h.T, dryTop = null, cloudTop = null, open = false;
  const path = [{ z, T: tp }];
  for (;;) {
    if (z + dz > topZ) { open = true; break; }
    const zn = z + dz;
    if (zn <= base) tp -= 0.0098 * dz;
    else tp -= moistLapse(tp, pressureAt(h.levels, zn)) * dz;
    z = zn;
    const te = interp(prof, 'T', z);
    if (te == null) { open = true; break; }
    path.push({ z, T: tp });
    if (tp < te) {
      if (z <= base) dryTop = z; else cloudTop = z;
      break;
    }
  }
  let cu = false;
  if (dryTop == null) {
    if (base < z) { cu = true; if (cloudTop == null) cloudTop = z; }
    else dryTop = z;
  }
  const top = cu ? base : dryTop; // highest height a pilot can use
  const topAgl = Math.max(0, top - elev);

  // Thermal strength: Deardorff velocity w*, heat flux estimated as 30 % of solar input.
  const tk = h.T + 273.15;
  const pS = pressureAt(h.levels, elev);
  const rho = (pS * 100) / (RD * tk);
  const heat = 0.3 * Math.max(0, h.sw || 0);
  const wstar = topAgl < 100 || heat <= 0 ? 0 : Math.min(5, Math.cbrt((G / tk) * (heat / (rho * CP)) * topAgl));

  // Wind in the layer the pilot flies in: launch wind at the bottom, model levels above it.
  const windProf = [{ z: elev, ws: h.ws, wd: h.wd }, ...above];
  const layerTop = Math.min(topZ, site.windy ? Math.max(top, elev + REACH_WINDY)
    : Math.max(usableThermal({ topAgl, wstar }) ? top : elev, elev + REACH));
  let airMax = { ws: 0, wd: h.wd };
  for (let zz = elev + 100; ; zz += 100) {
    const w = windAt(windProf, Math.min(zz, layerTop));
    if (w && w.ws > airMax.ws) airMax = w;
    if (zz >= layerTop) break;
  }
  const lee = windAt(windProf, elev + 400);
  const at = (p) => h.levels.find((l) => l.p === p) || null;

  return {
    base, cu, cloudTop, open, dryTop, top, topAgl, wstar,
    layerTop, airMax, lee, l850: at(850), l700: at(700),
    path, prof, windProf, levels: h.levels,
  };
}

// Heights (m above sea level) for the altitude grid of one day, highest first; the last row is the launch.
export function altitudeLevels(hours, site) {
  let hi = site.elev + 1500;
  for (const h of hours) {
    const a = h.a;
    if (!a || !h.daylight) continue;
    const top = a.cu ? Math.min(a.cloudTop ?? a.base, a.base + 1500) : a.top;
    hi = Math.max(hi, top + 400);
  }
  hi = Math.min(hi, 4000);
  const steps = [250, 500, 750, 1000, 1250, 1500, 1750, 2000, 2250, 2500, 2750, 3000, 3500, 4000];
  return [...steps.filter((z) => z > site.elev + 100 && z <= hi).reverse(), site.elev];
}

// Wind, temperature and layer (thermal / cloud) at height z for one hour.
export function conditionsAt(h, z, site) {
  const a = h.a;
  if (!a) return null;
  const launch = z === site.elev;
  const w = launch ? { ws: h.ws, wd: h.wd } : windAt(a.windProf, z);
  const T = launch ? h.T : interp(a.prof, 'T', z);
  // Each row stands for a band of about ±125 m around its height.
  const cloud = !launch && a.cu && z + 125 > a.base && z - 125 < (a.cloudTop ?? a.base);
  const thermal = !cloud && a.topAgl >= 150 && (launch || z - 125 < a.top);
  return { ws: w ? w.ws : null, wd: w ? w.wd : null, T, cloud, thermal, launch };
}

const wet = (h) => (h.pr ?? 0) >= 0.1 || (h.code ?? 0) >= 51;
export const isFog = (h) => h.code === 45 || h.code === 48 || (h.vis != null && h.vis < 1000 && !wet(h));

const SNOW_CODES = [71, 73, 75, 77, 85, 86];
// Snowfall of the preceding hour in cm: the model's own figure, else precipitation its weather code
// calls snow, else (no code either, as in ALADIN-SI) precipitation at 1 °C or colder. 1 mm ≈ 0.7 cm.
function snowOf(h) {
  if (h.sf != null) return h.sf;
  const pr = h.pr ?? 0;
  if (!pr) return 0;
  if (h.code != null) return SNOW_CODES.includes(h.code) ? pr * 0.7 : 0;
  return h.T != null && h.T <= 1 ? pr * 0.7 : 0;
}
// The record's precipitation (preceding hour) is snow.
export const isSnow = (h) => SNOW_CODES.includes(h.code) || snowOf(h) > 0;
const stormy = (h, a) => (h.code ?? 0) >= 95 || (h.cape ?? 0) >= 1500 || !!(a && a.cu && a.cloudTop >= 5000);

// Rain, snow and thunderstorms around every hour of a model run, and snow probably lying on the launch.
// Open-Meteo gives precipitation as the sum of the preceding hour, so the hour from h to h+1 is in the
// next record: an hour is wet when its own record or the next one is. The two hours after rain or snow
// stops are a caution: models often miss when it ends, and the launch and the wing are still wet.
// Thunderstorm risk an hour or two before or an hour after is a caution too. Snow on the launch: the
// model's snow depth from 1 cm, or at least 0.5 cm of new snow in the last 12 hours while it's under
// 5 °C (some models melt thin wet snow at once, others give no depth).
export function weatherContext(hours, an) {
  const n = hours.length;
  const ok = (k) => k >= 0 && k < n;
  const wetRec = hours.map(wet);
  const snowRec = hours.map(isSnow);
  const stormRec = hours.map((h, i) => stormy(h, an[i]));
  return hours.map((h, i) => {
    const recs = [i, i + 1].filter((k) => ok(k) && wetRec[k]);
    let fallen = 0;
    for (let k = Math.max(0, i - 11); k <= i; k++) fallen += snowOf(hours[k]);
    return {
      wet: recs.length > 0,
      snow: recs.some((k) => snowRec[k]),
      pr: Math.max(0, ...recs.map((k) => hours[k].pr ?? 0)),
      after: [i - 1, i - 2].some((k) => ok(k) && wetRec[k]),
      stormNear: [i - 2, i - 1, i + 1].some((k) => ok(k) && stormRec[k]),
      lying: (h.sd ?? 0) >= 0.01 || (fallen >= 0.5 && h.T != null && h.T < 5), // depth in m, snowfall in cm
    };
  });
}

export function scoreHour(h, a, site, prof, daylight, c = weatherContext([h], [a])[0]) {
  if (!a) return { state: 'nodata', reasons: [] };
  if (!daylight) return { state: 'night', reasons: [] };
  const r = [];
  const add = (sev, key, val) => r.push({ sev, key, val });

  // Any rain or snow in the hour rules it out: it soaks the wing, and a wet wing goes into a
  // parachutal stall more easily.
  if (h.code >= 95) add(2, 'thunder');
  if (c.wet) add(2, c.snow ? 'snow' : 'rain', c.pr >= 0.1 ? c.pr : null);
  else {
    if ((h.pp ?? 0) >= 60) add(1, 'showers', h.pp);
    if (c.after) add(1, 'afterPrecip');
    if (c.lying) add(prof.snowNoGo ? 2 : 1, 'snowGround');
  }

  if (h.ws > prof.wind) add(2, 'wind', h.ws);
  else if (h.ws > prof.wind * 0.8) add(1, 'windHigh', h.ws);
  if (h.gust != null) {
    if (h.gust > prof.gust) add(2, 'gust', h.gust);
    const sp = h.gust - h.ws;
    if (sp > prof.spread) add(2, 'gusty', sp);
    else if (sp > prof.spread * 0.7) add(1, 'gustyish', sp);
  }
  const di = dirIssue(h.ws, h.wd, site);
  if (di) add(di[0], di[1]);
  if (a.lee && site.dirs && site.dirs.length) {
    const off = offAngle(a.lee.wd, site.dirs);
    if (off > 112.5 && a.lee.ws >= 15) add(2, 'lee', a.lee.ws);
    else if (off >= 90 && a.lee.ws >= 6) add(1, 'leeRisk', a.lee.ws);
    // Calm at the launch with a light breeze above it from behind: that breeze sets the flow,
    // so the launch most likely gets it from behind too.
    else if ((h.ws ?? 0) < 2 && off > 112.5 && a.lee.ws >= 3) add(1, 'calmTail', a.lee.ws);
  }
  // Calm and sunny: the sunlit slope draws air up it, a slope facing away from the sun lets it drain
  // down, i.e. from behind on that launch. So both sides of a hill can't be good at the same time.
  if ((h.ws ?? 0) < 2 && (h.sw ?? 0) >= 150 && h.utc && site.dirs && site.dirs.length) {
    const az = sunAzimuth(site.lat, site.lon, h.utc);
    if (offAngle(az, site.dirs) > 110) add(1, 'shade');
  }
  if (a.airMax.ws > prof.air) add(2, 'air', a.airMax.ws);
  else if (a.airMax.ws > prof.air * 0.8) add(1, 'airHigh', a.airMax.ws);
  // As shown, to one decimal.
  if (prof.thermal && usableThermal(a) && a.wstar >= prof.thermal - 0.05) add(1, 'strongTh', a.wstar);
  if (a.base - site.elev < 100 && (h.ccl ?? 0) >= 60) add(2, 'cloudLaunch');
  // Fog: the model's fog weather code or visibility under 1 km. These are values for the model's grid
  // cell, so they describe the valley and landing more than a launch above the fog, but a landing in
  // fog rules the hour out either way. Low visibility in rain or snow isn't fog (rain has its own rule).
  // Under 1.5 km is below the VFR minimum; under 5 km without precipitation is a warning (mist, haze).
  if (isFog(h)) add(2, 'fog', h.vis);
  else if (h.vis != null && h.vis < 1500) add(2, 'vis', h.vis);
  else if (h.vis != null && h.vis < 5000 && !wet(h)) add(1, 'visLow', h.vis);
  if ((a.cu && a.cloudTop >= 5000) || (h.cape ?? 0) >= 1500) add(2, 'storm', h.cape);
  else {
    if ((h.cape ?? 0) >= 500 || (a.cu && a.cloudTop - a.base >= 2500)) add(1, 'overdev', h.cape);
    if (c.stormNear) add(1, 'stormNear');
  }

  r.sort((x, y) => y.sev - x.sev);
  const worst = r.length ? r[0].sev : 0;
  return { state: worst === 2 ? 'no' : worst === 1 ? 'maybe' : 'go', reasons: r };
}

function minutes(iso) { // "2026-11-18T07:05" -> minutes after midnight
  const t = iso.slice(11, 16).split(':');
  return +t[0] * 60 + +t[1];
}

// Full analysis of one location for one model: days with scored hours.
export function analyzeSite(parsed, site, profKey) {
  const prof = PROFILES[profKey] || PROFILES.student;
  // The gust that is shown and rated: in sunshine closer to the mean wind than the model says (gustSun in
  // MODELS), except on `windy` launches. `gustModel` is the model's own figure.
  const all = parsed.hours.map((h) => {
    const cut = h.gustK < 1 && !site.windy && h.gust != null && h.ws != null && h.gust > h.ws;
    return { ...h, gustModel: h.gust, gust: cut ? h.ws + h.gustK * (h.gust - h.ws) : h.gust };
  });
  // The whole run at once: an hour's rating also depends on the hours around it.
  const an = all.map((h) => analyzeHour(h, site));
  const ctx = weatherContext(all, an);
  return parsed.days.map((day) => {
    // Whole hours that count: from half an hour after sunrise, and the last one ends by sunset.
    const rise = day.sunrise ? minutes(day.sunrise) + 30 : 7 * 60;
    const set = day.sunset ? minutes(day.sunset) - 60 : 18 * 60;
    const hours = [];
    all.forEach((h, i) => {
      if (!h.time.startsWith(day.date)) return;
      const m = minutes(h.time);
      const daylight = m >= rise && m <= set;
      const s = scoreHour(h, an[i], site, prof, daylight, ctx[i]);
      hours.push({ ...h, hour: m / 60, a: an[i], ...s, daylight });
    });
    return { ...day, hours, summary: summarizeDay(hours, prof) };
  });
}

// Thermals a pilot can use: at least 150 m above launch and w* from 1 m/s (as shown, to one decimal).
// In weaker lift the wing sinks about as fast as the air rises (a weak overcast-day "thermal" is no use).
export const usableThermal = (a) => !!a && a.topAgl >= 150 && a.wstar >= 0.95;

export function summarizeDay(hours, prof) {
  const day = hours.filter((h) => h.daylight && h.state !== 'nodata');
  if (!day.length) return { state: 'nodata', goHours: 0 };
  let best = null, run = null;
  for (const h of day) {
    if (h.state === 'go') {
      if (!run) run = { from: h.hour, to: h.hour + 1, n: 0 };
      run.to = h.hour + 1; run.n++;
      if (!best || run.n > best.n) best = { ...run };
    } else run = null;
  }
  const goHours = day.filter((h) => h.state === 'go').length;
  const maybeHours = day.filter((h) => h.state === 'maybe').length;
  // Thermal figures come from the flyable hours with usable thermals.
  const therm = day.filter((h) => h.state !== 'no' && usableThermal(h.a));
  const pick = (f) => therm.reduce((m, h) => Math.max(m, f(h) || 0), 0);
  const state = best && best.n >= 2 ? 'go' : goHours || maybeHours >= 2 ? 'maybe' : 'no';
  // What explains the day: on a red one the most common reason among its red hours, on a yellow one the
  // most common caution among its yellow hours (or the red hours' reason if there are no yellow ones).
  const common = (st, sev) => {
    const counts = {};
    for (const h of day) if (h.state === st) for (const r of h.reasons.filter((x) => x.sev === sev)) counts[r.key] = (counts[r.key] || 0) + 1;
    return Object.keys(counts).sort((a, b) => counts[b] - counts[a])[0] || null;
  };
  const mainReason = state === 'go' ? null : (state === 'maybe' && common('maybe', 1)) || common('no', 2);
  return {
    state, window: best, goHours, maybeHours,
    topAgl: pick((h) => h.a.topAgl),
    top: pick((h) => h.a.top),
    base: pick((h) => h.a.cu && h.a.base),
    wstar: pick((h) => h.a.wstar),
    cu: therm.some((h) => h.a.cu),
    rating: rateDay(day, best, prof),
    mainReason,
  };
}

// Day rating 0–5 stars, from the longest safe window: 1 star for a safe window of 2 h or more,
// up to +2 for thermal height above launch, +1 for thermal strength, +1 for 5 or more hours
// with usable thermals in the window, −0.5 when the wind aloft is near the limit. Height and hours
// count only usable thermals (w* from 1 m/s).
export function rateDay(day, best, prof) {
  if (!best || best.n < 2) return 0;
  const win = day.filter((h) => h.hour >= best.from && h.hour < best.to && h.a);
  const max = (f) => win.reduce((m, h) => Math.max(m, f(h) || 0), 0);
  const th = win.filter((h) => usableThermal(h.a));
  const top = th.reduce((m, h) => Math.max(m, h.a.topAgl), 0), w = max((h) => h.a.wstar), air = max((h) => h.a.airMax.ws);
  let r = 1;
  r += top >= 1200 ? 2 : top >= 700 ? 1.5 : top >= 350 ? 1 : top >= 150 ? 0.5 : 0;
  r += w >= 2 ? 1 : w >= 1.3 ? 0.5 : 0;
  const soar = th.length;
  r += soar >= 5 ? 1 : soar >= 3 ? 0.5 : 0;
  if (prof && air > prof.air * 0.8) r -= 0.5;
  return Math.max(1, Math.min(5, Math.round(r)));
}

// Stability of the air above the launch: temperature gradient over the first 1500 m,
// the first inversion (temperature rising with height) and the freezing level.
export function stability(h, site) {
  const a = h.a;
  if (!a) return null;
  const pts = a.prof.filter((p) => p.T != null);
  const top = pts[pts.length - 1].z;
  const span = Math.min(1500, top - site.elev);
  const lapse = span >= 500 ? ((interp(pts, 'T', site.elev) - interp(pts, 'T', site.elev + span)) / span) * 1000 : null;
  let inv = null;
  for (let i = 1; i < pts.length && pts[i - 1].z < site.elev + 3500; i++) {
    const p0 = pts[i - 1], p1 = pts[i];
    if (p1.T - p0.T > 0.3) {
      if (!inv) inv = { base: p0.z, top: p1.z, dT: p1.T - p0.T };
      else if (Math.abs(inv.top - p0.z) < 1) { inv.top = p1.z; inv.dT += p1.T - p0.T; }
      else break;
    } else if (inv) break;
  }
  let zero = null;
  if (pts[0].T <= 0) zero = pts[0].z;
  else for (let i = 1; i < pts.length; i++) {
    if (pts[i].T <= 0) { const p0 = pts[i - 1], p1 = pts[i]; zero = p0.z + ((p1.z - p0.z) * p0.T) / (p0.T - p1.T); break; }
  }
  const cls = lapse == null ? null : lapse >= 8.5 ? 'unstable' : lapse >= 6.5 ? 'conditional' : lapse >= 4 ? 'stable' : 'veryStable';
  return { lapse, cls, inv, zero, surfaceInv: inv && inv.base <= site.elev + 1 };
}

// ---------- ensemble (ECMWF, 51 members) ----------
const ENS_VARS = ['wind_speed_10m', 'wind_direction_10m', 'wind_gusts_10m', 'precipitation', 'wind_speed_850hPa'];
export const ENS_MODEL = 'ecmwf_ifs025';

export async function fetchEnsemble(site, signal) {
  const p = new URLSearchParams({
    latitude: site.lat.toFixed(4), longitude: site.lon.toFixed(4), elevation: String(Math.round(site.elev)),
    hourly: ENS_VARS.join(','), models: ENS_MODEL, forecast_days: '7', timezone: 'auto', wind_speed_unit: 'kmh',
  });
  const res = await fetch('https://ensemble-api.open-meteo.com/v1/ensemble?' + p.toString(), { signal });
  if (!res.ok) throw await apiError(res);
  return res.json();
}

// Share of ensemble members that meet the basic limits (launch wind and direction, gusts, rain,
// wind at 850 hPa) for every hour: { 'YYYY-MM-DDTHH:00': 0..1 }.
// Wind aloft: the ensemble has it only at 850 hPa (about 1500 m), often far above where the pilot flies or
// with weaker wind than below. So each member's 850 hPa wind is scaled by how the strongest wind in the flown
// layer compares with 850 hPa in the model on the page (`hours`, from analyzeSite). In hours which that model
// doesn't have, it counts as it is from launches at 400 m up, and not at all from lower ones.
export function ensembleProb(json, site, prof, hours = []) {
  const h = json.hourly || {};
  const fix = labelFix(json) || ((at) => at);
  const share = new Map(hours.filter((x) => x.a?.l850)
    .map((x) => [x.time, Math.min(2, x.a.airMax.ws / Math.max(x.a.l850.ws, 10))])); // in light wind the ratio says nothing
  const members = Object.keys(h).filter((k) => k === 'wind_speed_10m' || k.startsWith('wind_speed_10m_member')).map((k) => k.slice('wind_speed_10m'.length));
  const col = (v, m) => h[v + m] || [];
  const out = {};
  (h.time || []).forEach((label, i) => {
    const time = fix(label), aloft = share.get(time) ?? (site.elev >= 400 ? 1 : 0);
    let n = 0, ok = 0;
    for (const m of members) {
      const ws = col('wind_speed_10m', m)[i];
      if (ws == null) continue;
      n++;
      const wd = col('wind_direction_10m', m)[i], g = col('wind_gusts_10m', m)[i];
      const w850 = col('wind_speed_850hPa', m)[i];
      // Rain is the sum of the preceding hour, so the hour itself is in the next record (as in weatherContext).
      const pr = Math.max(col('precipitation', m)[i] ?? 0, col('precipitation', m)[i + 1] ?? 0);
      let pass = ws <= prof.wind;
      if (pass && g != null) pass = g <= prof.gust && g - ws <= prof.spread;
      if (pass) pass = pr < 0.1;
      if (pass && w850 != null) pass = w850 * aloft <= prof.air;
      if (pass && wd != null) { const di = dirIssue(ws, wd, site); pass = !di || di[0] < 2; }
      if (pass) ok++;
    }
    out[time] = n ? ok / n : null;
  });
  return { prob: out, members: members.length };
}

// ---------- ground wetness ----------
// A small surface "bucket": rain fills it (at most 10 mm count), reference evapotranspiration and
// a little drainage (1 % an hour) empty it. Read at 10 h every day: from 3 mm it's wet, from
// 0.7 mm damp, below that dry. Five past days of ICON warm it up. A rough estimate: soil type,
// shade and grass length aren't known.
export async function fetchGround(site, signal) {
  const p = new URLSearchParams({
    latitude: site.lat.toFixed(4), longitude: site.lon.toFixed(4), elevation: String(Math.round(site.elev)),
    hourly: 'precipitation,et0_fao_evapotranspiration', models: 'icon_seamless',
    past_days: '5', forecast_days: '7', timezone: 'auto',
  });
  const res = await fetch('https://api.open-meteo.com/v1/forecast?' + p.toString(), { signal });
  if (!res.ok) throw await apiError(res);
  return res.json();
}

export function groundState(json) {
  const h = json.hourly || {}, time = h.time || [];
  const pr = h.precipitation || [], et = h.et0_fao_evapotranspiration || [];
  const fix = labelFix(json) || ((at) => at);
  const out = {};
  let w = 0, lastRain = null;
  for (let i = 0; i < time.length; i++) {
    if (pr[i] == null) continue; // past the end of the forecast
    w = Math.min(10, Math.max(0, w * 0.99 + pr[i] - (et[i] ?? 0)));
    if (pr[i] >= 0.2) lastRain = i;
    const at = fix(time[i]);
    if (at.endsWith('T10:00')) {
      let rain48 = 0;
      for (let k = Math.max(0, i - 47); k <= i; k++) rain48 += pr[k] ?? 0;
      out[at.slice(0, 10)] = { w, state: w >= 3 ? 'wet' : w >= 0.7 ? 'damp' : 'dry', rain48, lastRainH: lastRain == null ? null : i - lastRain };
    }
  }
  return out;
}

// ---------- wind field for the map's streamlines ----------
// A 0.75° grid over Croatia (80 points). One request brings all four heights for 7 days, so
// changing the day, hour or height costs no further requests (Open-Meteo counts every point).
export const WIND_GRID = { lat0: 42.0, lon0: 13.0, step: 0.75, nLat: 8, nLon: 10 };
export const WIND_LEVELS = ['10m', '925', '850', '700'];
const windVars = (l) => (l === '10m' ? ['wind_speed_10m', 'wind_direction_10m'] : [`wind_speed_${l}hPa`, `wind_direction_${l}hPa`]);

export async function fetchWindGrid(model, signal) {
  const g = WIND_GRID, lats = [], lons = [];
  for (let j = 0; j < g.nLat; j++) for (let i = 0; i < g.nLon; i++) { lats.push((g.lat0 + j * g.step).toFixed(2)); lons.push((g.lon0 + i * g.step).toFixed(2)); }
  const p = new URLSearchParams({
    latitude: lats.join(','), longitude: lons.join(','), hourly: WIND_LEVELS.flatMap(windVars).join(','), models: model,
    forecast_days: '7', timezone: 'Europe/Zagreb', wind_speed_unit: 'kmh',
  });
  const res = await fetch('https://api.open-meteo.com/v1/forecast?' + p.toString(), { signal });
  if (!res.ok) throw await apiError(res);
  const json = await res.json();
  const locs = Array.isArray(json) ? json : [json];
  // Compact form for storage: per level, speed and direction rounded, [point][hour].
  const pick = (h, k) => h[k] || h[`${k}_${model}`] || [];
  const levels = {};
  for (const l of WIND_LEVELS) {
    const [vs, vd] = windVars(l);
    levels[l] = { s: locs.map((loc) => pick(loc.hourly, vs).map((x) => (x == null ? null : Math.round(x)))), d: locs.map((loc) => pick(loc.hourly, vd)) };
  }
  const fix = labelFix(locs[0]) || ((at) => at);
  return { ...g, times: locs[0].hourly.time.map((at) => fix(at)), levels };
}

// u/v (km/h, toward east/north) for one level and hour, from the compact form.
export function windAtHour(data, level, idx) {
  const L = data.levels[level], n = data.nLat * data.nLon;
  const u = new Float32Array(n), v = new Float32Array(n);
  for (let k = 0; k < n; k++) {
    const ws = L.s[k][idx], wd = L.d[k][idx];
    if (ws == null || wd == null) { u[k] = NaN; v[k] = NaN; continue; }
    const r = (wd * Math.PI) / 180; // direction the wind comes from
    u[k] = -ws * Math.sin(r); v[k] = -ws * Math.cos(r);
  }
  return { lat0: data.lat0, lon0: data.lon0, step: data.step, nLat: data.nLat, nLon: data.nLon, u, v };
}

// An Error carrying the HTTP status and Open-Meteo's reason. A refusal for too many requests
// (HTTP 429) also carries `limit`: which limit and when it opens again (rateLimit below).
export async function apiError(res) {
  let reason = '';
  try { reason = (await res.json()).reason || ''; } catch (e) { /* not JSON */ }
  const err = new Error(reason || String(res.status));
  err.status = res.status;
  if (res.status === 429) err.limit = rateLimit(reason, res.headers);
  return err;
}

// Open-Meteo's free service counts the requests of each internet connection (IP address) in fixed
// windows: 600 a minute, 5,000 an hour and 10,000 a day (UTC). Requests are weighed: a place with up
// to 10 variables counts 1, with Termika's 67 variables 6.7, so a site page's eight models count about 54
// and one model for all 46 built-in sites 184 to 308 (hourlyVars). A refused request costs nothing.
// Its reason names the full window ("Minutely API request limit exceeded…", "Hourly …", "Daily …",
// "Too many concurrent requests"); X-RateLimit-Reset (Unix seconds) says when it opens again.
// Source: open-meteo/open-meteo, RateLimiter.swift and ForecastApiResult.swift; checked 2026-12-02.
// Returns { kind: 'minute' | 'hour' | 'day' | 'busy', until: ms }.
export function rateLimit(reason, headers, now = Date.now()) {
  const r = String(reason || '');
  const kind = /minute|minutely/i.test(r) ? 'minute' : /hour/i.test(r) ? 'hour' : /daily|\bday\b/i.test(r) ? 'day' : 'busy';
  const header = (k) => { try { return headers && headers.get ? headers.get(k) : null; } catch (e) { return null; } };
  const ok = (t) => Number.isFinite(t) && t > now && t < now + 26 * 3600e3;
  const after = now + parseFloat(header('retry-after')) * 1000;
  const reset = parseFloat(header('x-ratelimit-reset')) * 1000;
  let until;
  if (ok(after)) until = after;
  else if (kind === 'busy') until = now + 10e3;
  else if (ok(reset)) until = reset;
  else if (kind === 'minute') until = now + 60e3;
  else if (kind === 'hour') until = (Math.floor(now / 3600e3) + 1) * 3600e3 + 60e3;
  else until = (Math.floor(now / 86400e3) + 1) * 86400e3 + 60e3;
  return { kind, until };
}
