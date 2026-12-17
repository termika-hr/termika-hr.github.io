// Built-in launch sites.
// Coordinates and heights: HR XC liga waypoint file (airtribune.com, hr-xc-liga-2020.SeeYou.cup)
// and the HR XC liga 2018–2020 site list. Wind directions: the same site list, istra.hr and visitsinj.hr.
// Since 2026-11-20, launches with a club station in the flumen.club network (PJK Flumen; used with
// the clubs' permission) take the clubs' own "good" directions (green); their "marginal" ones
// (yellow) fall within Termika's 45° caution band anyway. Sites added from that network take its
// coordinates and station heights, cross-checked with the slope direction of the terrain.
// `dirsWarn`: the clubs' marginal (yellow) sectors; with it, `dirs` are exact 22.5° sectors (see dirClass in meteo.js).
// `check: true` marks a direction that no source states outright; confirm it with the local club.
// `pro: true`: experienced pilots only, as the source says; the best-sites list leaves it out for students.
// `closed: true`: closed to individual flying, as the source says; the best-sites list leaves it out.
// `windy: true`: the models give far too little wind here. On 9-12 December 2026, from 08 to 16 h, the club
// stations measured on average 18 km/h on Strahinjčica and 17 on Ravna gora (south), while ALADIN-CE gave 7
// and 8 at the launch; on eight other launches the difference was 4 km/h at most. Until that is corrected
// from more measurements, wind aloft and gusts keep the stricter rules there (analyzeHour and analyzeSite in
// meteo.js). The north launches are on the same ridges.

export const REGIONS = ['north', 'istria', 'lika', 'dalmatia'];
// HACZ (Croatian Civil Aviation Agency, CCAA) Infolist "Parajedriličarstvo", 2013: approved launch sites
// with coordinates, heights and wind directions. Sites added from it on 2026-11-22; where it gives no
// direction, the direction comes from the terrain slope (and the landing field) and is marked `check`.
const CCAA = { hr: 'HACZ (CCAA) Infolist Parajedriličarstvo, 2013.', en: 'CCAA Infolist Paragliding, 2013' };
const CCAA_TERRAIN = { hr: 'HACZ (CCAA) Infolist Parajedriličarstvo, 2013.; smjer iz modela terena', en: 'CCAA Infolist Paragliding, 2013; direction from a terrain model' };
// OpenStreetMap (ODbL), compared on 2026-12-17: launches mapped there that Termika lacked. Nobody but the
// mappers vouches for them, so they are marked `check` and the note says so. Left out for want of a position
// or an agreed direction: Veli Mlun and Tićarija (istra.hr gives no coordinates), Pećnik (one source says
// NW-NE, another E-SE), Trnavac near Plitvice (no sign that it is a launch).
const OSM_TERRAIN = { hr: '© OpenStreetMap contributors (položaj i visina); smjer iz modela terena', en: '© OpenStreetMap contributors (position and height); direction from a terrain model' };
const OSM_TERRAIN_H = { hr: '© OpenStreetMap contributors (položaj); visina i smjer iz modela terena', en: '© OpenStreetMap contributors (position); height and direction from a terrain model' };
const OSM_ONLY = { hr: 'Ucrtano samo u OpenStreetMapu: kod lokalnog kluba provjeri leti li se ovdje još i smije li se.', en: 'Mapped only in OpenStreetMap: ask the local club whether it is still flown and allowed.' };
const CLUB = (who) => ({ hr: `klupska mreža flumen.club (${who})`, en: `club network flumen.club (${who})` });
// ZK Aerotika (Zagreb) lists the good (green) and marginal (yellow) directions of eight launches on
// zkaerotika.hr/meteorologija/meteo, in 8 points. Compared 2026-11-28: the same as Termika's for Ravna gora
// (both launches), Bjelopolje, Tribalj and Gašparac. It differs for Japetić (S, SW / SE), Kalnik (S, SW / SE)
// and Ivanščica (NE / N, E); those keep the directions of the club whose station is on the launch.
// Its "Buzet" (SW, S, SE / W) names no launch, so neither Buzet launch cites it.
const AEROTIKA = (src) => ({ hr: `${src.hr}; iste smjerove navodi i ZK Aerotika`, en: `${src.en}; ZK Aerotika gives the same directions` });
const WITH_CLUB = (base, who) => ({ hr: `${base.hr ?? base}; smjerovi: klupska mreža flumen.club (${who})`, en: `${base.en ?? base}; directions: club network flumen.club (${who})` });

// Nubigena school sites (`school: true`): coordinates from the school's list of flying sites.
// Heights and slope directions there come from the Copernicus 90 m terrain model (Open-Meteo elevation API);
// Hruševec and Kupljenovo istok: direction from the site name, confirmed by the terrain.
// Kupljenovo istok and sjever, Hruševec jug and sjever, Radoboj, Gornja Pušća: directions from the Nubigena
// instructor (8-point, so each counts as a 45° sector), passed on by the user, 2026-11-20.
// Radoboj and Gornja Pušća: launch positions from the user, 2026-11-20 (heights from the terrain model;
// the slopes face WSW and SSW).
// Borje: directions from the club station there (flumen.club), 2026-11-20.
const NUBI_INSTR = { hr: 'Nubigena (koordinate; smjerovi od instruktora); visina iz modela terena', en: 'Nubigena (coordinates; directions from the instructor); height from a terrain model' };

export const SITES = [
  {
    id: 'kupljenovo-istok', name: 'Kupljenovo istok', region: 'north', school: true,
    lat: 45.9386, lon: 15.8065, elev: 159, dirs: ['NE', 'E'], src: NUBI_INSTR,
  },
  {
    id: 'kupljenovo-sjever', name: 'Kupljenovo sjever', region: 'north', school: true,
    lat: 45.9523, lon: 15.7922, elev: 202, dirs: ['N', 'NE'], src: NUBI_INSTR,
  },
  {
    id: 'hrusevec-jug', name: 'Hruševec jug', region: 'north', school: true,
    lat: 45.9306, lon: 15.7763, elev: 201, dirs: ['S', 'SW'], src: NUBI_INSTR,
  },
  {
    id: 'hrusevec-sjever', name: 'Hruševec sjever', region: 'north', school: true,
    lat: 45.9386, lon: 15.7916, elev: 197, dirs: ['N'], src: NUBI_INSTR,
  },
  {
    id: 'gornja-pusca', name: 'Gornja Pušća', region: 'north', school: true,
    lat: 45.9235, lon: 15.7669, elev: 221, dirs: ['S'], src: NUBI_INSTR,
  },
  {
    id: 'radoboj', name: 'Radoboj', region: 'north', school: true,
    lat: 46.1737, lon: 15.9232, elev: 409, dirs: ['SW', 'W'], src: NUBI_INSTR,
  },
  {
    id: 'borje', name: 'Borje (Kalnik)', region: 'north', school: true,
    lat: 46.1270, lon: 16.4363, elev: 442, dirs: ['SE', 'SSE', 'S', 'SSW', 'SW'], dirsWarn: ['ESE', 'WSW'], src: WITH_CLUB({ hr: 'Nubigena (koordinate)', en: 'Nubigena (coordinates)' }, 'PK Feniks'),
  },
  {
    id: 'ivanscica', name: 'Ivanščica', region: 'north',
    lat: 46.1818, lon: 16.1268, elev: 1050, dirs: ['NNE', 'NE', 'ENE', 'E', 'ESE'], dirsWarn: ['N'],
    src: WITH_CLUB('HR XC liga', 'KPJ Let Ivanec'),
  },
  {
    id: 'ravna-gora-jug', name: 'Ravna gora – jug', region: 'north',
    lat: 46.2710, lon: 15.9842, elev: 660, dirs: ['S', 'SSW', 'SW'], dirsWarn: ['SSE', 'WSW'], windy: true,
    src: AEROTIKA(WITH_CLUB('HR XC liga, lepoglava-info.hr', 'KPJ Let Ivanec')),
    note: { hr: 'Južni start, prema Trakošćanu. Klub „Let” Ivanec.', en: 'South launch, facing Trakošćan. Club “Let”, Ivanec.' },
  },
  {
    id: 'ravna-gora-sjever', name: 'Ravna gora – sjever', region: 'north',
    lat: 46.2830, lon: 16.0094, elev: 620, dirs: ['N', 'NNW', 'NW'], dirsWarn: ['NNE', 'WNW'], windy: true,
    src: AEROTIKA(WITH_CLUB('HR XC liga, lepoglava-info.hr', 'KPJ Let Ivanec')),
    note: { hr: 'Sjeverni start, prema Višnjici. KSL „Kolibri”.', en: 'North launch, facing Višnjica. Club “Kolibri”.' },
  },
  {
    id: 'strahinjcica', name: 'Strahinjčica', region: 'north',
    lat: 46.1853, lon: 15.8958, elev: 720, dirs: ['SE', 'SSE', 'S', 'SSW', 'SW'], dirsWarn: ['ESE', 'WSW'], windy: true,
    src: WITH_CLUB('HR XC liga', 'KPJ Jastreb'),
  },
  {
    id: 'strahinjcica-sjever', name: 'Strahinjčica – sjever', region: 'north',
    lat: 46.1867, lon: 15.8851, elev: 640, dirs: ['N'], windy: true,
    src: 'HR XC liga',
  },
  {
    id: 'kalnik', name: 'Kalnik – zapadni start', region: 'north',
    lat: 46.1310, lon: 16.4529, elev: 580, dirs: ['S', 'SSW'], dirsWarn: ['SE', 'SSE', 'SW'],
    src: WITH_CLUB('HR XC liga, visitkrizevci.hr', 'PK Feniks'),
    note: { hr: 'Kalnik ima dva starta (zapadni i „Rampa”). PK Fenix.', en: 'Kalnik has two launches (west and “Rampa”). Club Fenix.' },
  },
  {
    id: 'japetic', name: 'Japetić', region: 'north', school: true,
    lat: 45.7410, lon: 15.6036, elev: 805, dirs: ['S'], dirsWarn: ['SSE'],
    src: WITH_CLUB('HR XC liga', 'LK Parafreek'),
  },
  {
    id: 'tribalj', name: 'Tribalj', region: 'istria', school: true,
    lat: 45.2397, lon: 14.6831, elev: 773, dirs: ['S', 'SSW', 'SW'], dirsWarn: ['SE', 'SSE', 'WSW', 'W'],
    src: AEROTIKA(WITH_CLUB('HR XC liga', 'PJK Flumen')),
  },
  {
    id: 'zavoj', name: 'Buzet – Zavoj', region: 'istria',
    lat: 45.4446, lon: 13.9650, elev: 510, dirs: ['SW', 'WSW', 'W'], dirsWarn: ['SSW', 'WNW'],
    src: WITH_CLUB('istra.hr, HR XC liga', 'donacija istarskih parajedriličara'),
    note: { hr: 'Nije za južne vjetrove zbog rotora. Plaća se startnina.', en: 'Not for southerly winds because of rotor. Daily launch fee.' },
  },
  {
    id: 'raspadalica', name: 'Raspadalica', region: 'istria',
    lat: 45.4238, lon: 13.9982, elev: 546, dirs: ['S', 'SW'], closed: true,
    src: 'istra.hr',
    note: { hr: 'Zatvoreno za individualno letenje (istra.hr).', en: 'Closed to individual flying (istra.hr).' },
  },
  {
    id: 'zbevnica', name: 'Žbevnica', region: 'istria',
    lat: 45.4567, lon: 14.0239, elev: 902, dirs: ['N', 'NE'],
    src: 'istra.hr',
    note: { hr: 'Sletište kod sela Dane. Start nije obilježen.', en: 'Landing near the village of Dane. Launch is unmarked.' },
  },
  {
    id: 'brgud', name: 'Učka – Brgud', region: 'istria',
    lat: 45.2403, lon: 14.1945, elev: 810, dirs: ['SW', 'WSW', 'W'], dirsWarn: ['S', 'SSW', 'WNW'],
    src: WITH_CLUB('HR XC liga, pp-ucka.hr', 'Šušnjevica: istarski parajedriličari i PJK Flumen'),
    note: { hr: 'U Parku prirode Učka.', en: 'Inside Učka Nature Park.' },
  },
  {
    id: 'kastelir', name: 'Kaštelir', region: 'istria',
    lat: 45.3308, lon: 13.6682, elev: 163, dirs: ['W'],
    src: { hr: 'paragliding.hr (koordinate i visina); smjer: GoHanggliding wiki; položaj potvrđen u OpenStreetMapu', en: 'paragliding.hr (coordinates and height); direction: GoHanggliding wiki; position confirmed in OpenStreetMap' },
    note: { hr: 'Vrlo ravan start. Sletište je u dolini Mirne.', en: 'Very flat launch. Landing in the Mirna valley.' },
  },
  {
    id: 'motovun', name: 'Motovun', region: 'istria',
    lat: 45.3369, lon: 13.8280, elev: 252, dirs: ['SW', 'W', 'NW'],
    src: { hr: 'PJK Paragliding Istra (položaj, smjerovi, pravila); visina: paragliding.hr', en: 'PJK Paragliding Istra (position, directions, rules); height: paragliding.hr' },
    note: { hr: 'Strm i uzak start ispod gradskih zidina, na zemljištu koje je zakupio klub PJK Paragliding Istra: javi se klubu. Po istoku i sjeveroistoku start je u rotoru, a vjetrulja može pokazivati dobar smjer. Na startu puše slabije nego iznad brda.', en: 'Steep, narrow launch below the town walls, on land leased by the club PJK Paragliding Istra: contact the club. In easterly and north-easterly wind the launch is in rotor, though the windsock may show a good direction. The wind on launch is weaker than above the hill.' },
  },
  {
    id: 'brest-ucka', name: 'Brest pod Učkom', region: 'istria',
    lat: 45.3320, lon: 14.1485, elev: 556, dirs: ['SW'],
    src: { hr: 'GoHanggliding wiki; smjer odgovara modelu terena', en: 'GoHanggliding wiki; the direction matches the terrain model' },
    note: { hr: 'Sletište je jugozapadno od starta, na oko 250 m. Prije leta provjeri pravila kod lokalnog kluba.', en: 'Landing south-west of the launch, at about 250 m. Check the rules with the local club before flying.' },
  },
  {
    id: 'breg-labin', name: 'Breg (Labin)', region: 'istria',
    lat: 45.0622, lon: 14.0784, elev: 293, dirs: ['W'], check: true,
    src: OSM_TERRAIN,
    note: OSM_ONLY,
  },
  {
    id: 'plesivica', name: 'Plešivica', region: 'north',
    lat: 45.7372, lon: 15.6681, elev: 779, dirs: ['SSE', 'S'], dirsWarn: ['ESE', 'SE', 'SSW'],
    src: CLUB('PJK Zagreb'),
  },
  {
    id: 'preseka', name: 'Preseka (Plešivica)', region: 'north',
    lat: 45.7505, lon: 15.6467, elev: 695, dirs: ['E'], check: true,
    src: OSM_TERRAIN_H,
    note: OSM_ONLY,
  },
  {
    id: 'jugovec', name: 'Jugovec', region: 'north',
    lat: 46.1979, lon: 16.3520, elev: 314, dirs: ['S', 'SSW', 'SW'], dirsWarn: ['SSE', 'WSW'],
    src: CLUB('ZK Perun'),
  },
  {
    id: 'korija', name: 'Korija (Virovitica)', region: 'north',
    lat: 45.8463, lon: 17.3284, elev: 133, dirs: ['N', 'NNE', 'S', 'SSW'], dirsWarn: ['NE', 'SSE', 'SW', 'NNW'],
    src: CLUB('Aeroklub Virovitica'),
    note: { hr: 'Aerodrom: smjerovi su smjerovi uzletne staze.', en: 'Airfield: the directions are those of the runway.' },
  },
  {
    id: 'sljeme-glistin', name: 'Sljeme – Glistin start', region: 'north',
    lat: 45.9169, lon: 15.9206, elev: 550, dirs: ['NW', 'N', 'NE'],
    src: CCAA,
    note: { hr: 'Sjeverna strana Medvednice, iznad Gornje Bistre. Sletište: parkiralište u Gornjoj Bistri. PK Zagreb.', en: 'North side of Medvednica, above Gornja Bistra. Landing: the car park in Gornja Bistra. PK Zagreb.' },
  },
  {
    id: 'mali-kalnik', name: 'Mali Kalnik', region: 'north',
    lat: 46.1206, lon: 16.4114, elev: 364, dirs: ['SW', 'W'],
    src: CCAA,
    note: { hr: 'Padina Maloga Kalnika, 1,5 km od Gornje Rijeke. Sletište podno Maloga Kalnika, istočno od Deklešanca. PG Feniks.', en: 'Slope of Mali Kalnik, 1.5 km from Gornja Rijeka. Landing below Mali Kalnik, east of Deklešanec. PG Feniks.' },
  },
  {
    id: 'plis', name: 'Pliš (Papuk)', region: 'north',
    lat: 45.4758, lon: 17.6500, elev: 559, dirs: ['S'], check: true,
    src: CCAA_TERRAIN,
    note: { hr: 'Južna strana Papuka, 1 km od Velike. Sletište u podnožju Pliša. Letački klub Bumbar (Požega). Položaj iz dokumenta ne odgovara visini terena: provjeri točnu lokaciju starta.', en: 'South side of Papuk, 1 km from Velika. Landing at the foot of Pliš. Club Bumbar (Požega). The position in the document doesn’t match the terrain height: check where the launch is.' },
  },
  {
    id: 'zbelac', name: 'Grobnik – Žbelac', region: 'istria',
    lat: 45.3983, lon: 14.5459, elev: 860, dirs: ['WSW', 'W'], dirsWarn: ['SSW', 'SW', 'WNW'],
    src: CLUB('PJK Flumen'),
  },
  {
    id: 'duplja', name: 'Duplja (Novi Vinodolski)', region: 'istria',
    lat: 45.1469, lon: 14.8049, elev: 301, dirs: ['S', 'SSW', 'SW', 'WSW'], dirsWarn: ['E', 'ESE', 'SE', 'SSE', 'W', 'WNW'],
    src: CLUB('KTD Ivanj'),
  },
  {
    id: 'lic', name: 'Lič (Mala Viševica)', region: 'istria',
    lat: 45.2787, lon: 14.7714, elev: 1058, dirs: ['SW', 'W'],
    src: CCAA,
    note: { hr: 'Ispod vrha Male Viševice, obraslo vegetacijom. Sletište: Ličko polje. DEŠ Adrenalin (Delnice).', en: 'Below the top of Mala Viševica, overgrown. Landing: Ličko polje. DEŠ Adrenalin (Delnice).' },
  },
  {
    id: 'ucka-vrh', name: 'Učka – vrh', region: 'istria',
    lat: 45.2850, lon: 14.2020, elev: 1396, dirs: ['W', 'NW'],
    src: CCAA,
    note: { hr: 'Vrlo strm i kratak start. Sletište: Boljunsko polje. KSL Homo volans.', en: 'Very steep, short launch. Landing: Boljunsko polje. KSL Homo volans.' },
  },
  {
    id: 'gasparac', name: 'Gašparac', region: 'lika',
    lat: 44.8164, lon: 15.2911, elev: 690, dirs: ['NNE', 'NE'], dirsWarn: ['N', 'ENE', 'NW', 'NNW'],
    src: AEROTIKA(CLUB('PK Leteći medvjedići')),
  },
  {
    id: 'bjelopolje', name: 'Bjelopolje', region: 'lika',
    lat: 44.7047, lon: 15.8197, elev: 1156, dirs: ['SW', 'WSW'], dirsWarn: ['SSW', 'W'],
    src: AEROTIKA(CLUB('PK Leteći medvjedići')),
  },
  {
    id: 'libinje', name: 'Libinje', region: 'lika',
    lat: 44.2897, lon: 15.5703, elev: 944, dirs: ['S', 'SSW', 'SW'], dirsWarn: ['SE', 'SSE', 'WSW'],
    src: CLUB('KSL Fobos i prijatelji s Libinja'),
  },
  {
    id: 'postak', name: 'Poštak', region: 'lika',
    lat: 44.2530, lon: 16.1058, elev: 1243, dirs: ['SSW', 'SW', 'WSW'], dirsWarn: ['S', 'W'],
    src: CLUB('KSL Fobos i prijatelji s Libinja'),
  },
  {
    id: 'visocica', name: 'Visočica (Velebit)', region: 'lika',
    lat: 44.4322, lon: 15.3608, elev: 1430, dirs: ['NNW', 'N', 'NNE'], dirsWarn: ['NE', 'NW'], check: true,
    src: { hr: 'klupska mreža flumen.club (koordinate i visina); smjerovi iz modela terena i od pilota', en: 'club network flumen.club (coordinates and height); directions from a terrain model and a pilot' },
  },
  {
    id: 'promina', name: 'Promina', region: 'dalmatia',
    lat: 43.9258, lon: 16.1654, elev: 1066, dirs: ['S', 'SW', 'W', 'WNW', 'NW'],
    src: 'HR XC liga',
  },
  {
    id: 'greda', name: 'Greda (Hrvace, Sinj)', region: 'dalmatia',
    lat: 43.8297, lon: 16.6425, elev: 861, dirs: ['S', 'SW'],
    src: { hr: 'HR XC liga, visitsinj.hr; smjerovi: HACZ (CCAA) 2013.', en: 'HR XC liga, visitsinj.hr; directions: CCAA 2013' },
    note: { hr: 'Termika često već ujutro. KSL Pegaz.', en: 'Thermals often start early. Club Pegaz.' },
  },
  {
    id: 'svilaja', name: 'Svilaja', region: 'dalmatia',
    lat: 43.7903, lon: 16.4969, elev: 1230, dirs: ['NE', 'ENE'], check: true,
    src: CCAA_TERRAIN,
    note: { hr: 'Iznad sela Potravlje. Sletište: travnata površina u Potravlju. KSL Pegaz.', en: 'Above the village of Potravlje. Landing: a grassy field in Potravlje. KSL Pegaz.' },
  },
  {
    id: 'omis', name: 'Omiš – Borak', region: 'dalmatia',
    lat: 43.4392, lon: 16.7144, elev: 230, dirs: ['WSW', 'W'], check: true,
    src: CCAA_TERRAIN,
    note: { hr: 'Omiška Dinara, zaselak Borak. Sletište u Omišu. KSL Pegaz. Položaj iz dokumenta ne odgovara visini terena: provjeri točnu lokaciju starta.', en: 'Omiška Dinara, hamlet of Borak. Landing in Omiš. KSL Pegaz. The position in the document doesn’t match the terrain height: check where the launch is.' },
  },
  {
    id: 'biokovo-przinovac', name: 'Biokovo – Pržinovac', region: 'dalmatia',
    lat: 43.3019, lon: 17.0512, elev: 1300, dirs: ['S', 'SW'], pro: true,
    src: CCAA,
    note: { hr: 'Samo za iskusne pilote: kamenit start. Sletište: Ramova (Makarska). KPJ Edel.', en: 'Experienced pilots only: rocky launch. Landing: Ramova (Makarska). KPJ Edel.' },
  },
  {
    id: 'biokovo-miletin-bor', name: 'Biokovo – Miletin Bor', region: 'dalmatia',
    lat: 43.3259, lon: 17.0069, elev: 650, dirs: ['S', 'SW'], check: true, pro: true,
    src: CCAA,
    note: { hr: 'Samo za iskusne pilote: strm, kamenit start (sipar). Sletište: Ramova (Makarska). KPJ Edel. Položaj iz dokumenta ne odgovara visini terena: provjeri točnu lokaciju starta.', en: 'Experienced pilots only: steep, rocky launch (scree). Landing: Ramova (Makarska). KPJ Edel. The position in the document doesn’t match the terrain height: check where the launch is.' },
  },
  {
    id: 'hum-vis', name: 'Hum (Vis)', region: 'dalmatia',
    lat: 43.0358, lon: 16.1147, elev: 565, dirs: ['WNW'], check: true,
    src: CCAA_TERRAIN,
    note: { hr: 'Ispred crkvice Sv. Duha; na sam vrh Huma se ne smije (vojna baza). Sletište: Lokvica u Komiži. KPJ Kaleb.', en: 'In front of the chapel of Sv. Duh; the top of Hum is off limits (military base). Landing: Lokvica in Komiža. KPJ Kaleb.' },
  },
];
