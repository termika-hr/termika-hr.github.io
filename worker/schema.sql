-- Termika visit counter (D1 database "termika-stats", binding STATS; see src/index.js: /hit, /stats).
-- Anonymous: no IP addresses, no cookies, nothing stored on the visitor's phone. A visitor is a hash of
-- IP address and browser with a random salt of the day; salts and hashes are deleted after a day, so
-- a phone counts once a day and can't be followed from one day to the next.
-- Apply: npx wrangler d1 execute termika-stats --remote --file schema.sql   (--local for wrangler dev)

-- Page views: one per page a visitor opens (list, map, a launch, a map point).
CREATE TABLE IF NOT EXISTS views (
  day TEXT NOT NULL,      -- YYYY-MM-DD, Croatian time
  view TEXT NOT NULL,     -- list | map | site | point
  site TEXT NOT NULL,     -- launch id for 'site' views ('custom' = a pilot's own site), else ''
  lang TEXT NOT NULL,     -- hr | en
  mode TEXT NOT NULL,     -- app (installed) | web
  device TEXT NOT NULL,   -- mobile | desktop
  n INTEGER NOT NULL,
  PRIMARY KEY (day, view, site, lang, mode, device)
);

-- Visitors: one per phone or computer per day, with what its first page view of the day said.
CREATE TABLE IF NOT EXISTS visits (
  day TEXT NOT NULL,
  country TEXT NOT NULL,  -- two letters, from Cloudflare
  ref TEXT NOT NULL,      -- site the visitor came from (host name only), '' when opened directly
  mode TEXT NOT NULL,
  device TEXT NOT NULL,
  lang TEXT NOT NULL,
  n INTEGER NOT NULL,
  PRIMARY KEY (day, country, ref, mode, device, lang)
);

-- Today's visitor hashes (for counting each visitor once) and the salt of the day. Deleted daily.
CREATE TABLE IF NOT EXISTS visitors (day TEXT NOT NULL, h TEXT NOT NULL, n INTEGER NOT NULL, PRIMARY KEY (day, h)) WITHOUT ROWID;
CREATE TABLE IF NOT EXISTS salts (day TEXT PRIMARY KEY, salt TEXT NOT NULL) WITHOUT ROWID;
