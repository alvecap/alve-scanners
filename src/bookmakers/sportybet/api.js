// SportyBet Nigeria — API directe (pas de Cloudflare).
// 2 endpoints :
//   /api/ng/factsCenter/pcUpcomingEvents      → liste prématch avec markets inclus
//   /api/ng/factsCenter/liveOrPrematchEvents  → matchs live (score + temps + markets)
//   /api/ng/factsCenter/event?eventId=...     → détails d'un match (refresh cotes fresh)
const BASE = 'https://www.sportybet.com';

const HDR = {
  'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/151.0.0.0 Safari/537.36',
  'Accept': '*/*',
  'Accept-Language': 'en',
  'Referer': 'https://www.sportybet.com/ng/sport/football/today',
  'Origin': 'https://www.sportybet.com',
  'Cookie': 'locale=en; device-id=b0671631-24f3-4e60-a281-117254ea1551; sb_country=ng',
  'clientid': 'web',
  'operid': '2',
  'platform': 'web',
};

// Sport IDs SportyBet (SportRadar) : sr:sport:1 = football, sr:sport:2 = basket, sr:sport:5 = tennis.
// IMPORTANT : la liste doit EXACTEMENT correspondre aux IDs consommes par
// sportybetFlatOdds dans parse.js. Un ID demande mais pas parse = bande passante
// gaspillee ; un ID parse mais pas demande = jamais recu = marche perdu.
//
// FOOT (parse.js:34-117) : 1=1X2, 18=O/U, 10=DC, 29=BTTS, 11=DNB, 26=O/E,
//   16=Asian Hcp FT, 60=1MT 1X2, 68=1MT O/U.
//   NE PAS mettre 60100 (variante 2UP Early Payout ignoree explicitement), 14
//   (score-based hcp, pas Asian), 36 (jamais consomme).
// TENNIS (parse.js:376-464) : 186=Winner, 187=Game Hcp, 188=Set Hcp, 189=Total Games,
//   190=P1 Total, 191=P2 Total, 196=Exact Sets, 198=O/E games, 202=Set N Winner,
//   203=Set N Hcp, 204=Set N Total, 314=Total Sets 2.5.
// BASKET (incl OT) : 219=Winner, 223=Asian Hcp, 225=Total, 227=Home TT, 228=Away TT, 229=Odd/Even.
//                    60=1H 1X2, 66=1H Asian Hcp, 68=1H Total, 83=2H 1X2.
//                    235=Q1-Q4 1X2 (spec.quarternr), 303=Q1-Q4 Hcp, 236=Q1-Q4 Total, 304=Q1-Q4 O/E.
// Extension 2026-08-17 : ajout Corners (162 1X2, 165 Handicap, 166 Total, 172 O/E,
// 173 1H 1X2, 176 1H Handicap, 177 1H Total, 183 1H O/E) — parseur ajouté simultanément.
// VAGUE 1 (2026-08-19) : ajout des IDs que parse.js sait deja lire mais qui
// n'etaient JAMAIS demandes a l'API - les branches du switch ne se declenchaient
// donc jamais (Clean Sheet 31/32 + 76/77 1MT + 96/97 2MT, Pair/Impair par equipe
// 27/28, Total corners par equipe 900300/900301).
const MARKET_IDS_FOOTBALL = '1,10,11,16,18,26,27,28,29,31,32,60,68,76,77,96,97,162,165,166,172,173,176,177,183,900300,900301';
const MARKET_IDS_TENNIS = '186,187,188,189,190,191,196,198,202,203,204,314';
// Ajout audit 2026-08-11 : 74 (1H O/E), 88 (2H Asian Hcp), 94 (2H O/E)
const MARKET_IDS_BASKET = '219,223,225,227,228,229,60,66,68,74,83,88,94,235,236,303,304';
// HOCKEY (SportRadar UOF sr:sport:4). Market IDs a probe : 1=1X2, 18=Total,
// 16=Asian Hcp, 26=O/E, 27=BTTS. Structure similaire foot pour marches match.
// Puisque hockey a 3 periodes avec draw possible on garde 1X2 (id=1).
const MARKET_IDS_HOCKEY = '1,10,18,16,26,27,29,86';
// Volleyball SportyBet : sr:sport:23 (SportRadar UOF standard, confirme via probe).
// Market IDs volley : 186=Winner, 202=1st set winner, 309=1st set point handicap,
// 311=1st set O/E, 26=O/E match, 196=Exact sets. Note pas de 187/188 (game hcp),
// remplaces par 309 (point handicap sets).
const MARKET_IDS_VOLLEYBALL = '186,202,309,311,26,196,201';
// Handball : sr:sport:6 (probe 2026-11-13 : 107 matchs a venir, Bundesliga incluse).
export const SB_SPORT_IDS = { football: 'sr:sport:1', tennis: 'sr:sport:5', basket: 'sr:sport:2', hockey: 'sr:sport:4', volleyball: 'sr:sport:23', table_tennis: 'sr:sport:20', handball: 'sr:sport:6' };
// Table Tennis : SR utilise les mêmes market IDs que tennis (structure sets identique).
// 186=Winner, 187=Points handicap, 188=Set handicap, 189=Total points match,
// 190/191=TT home/away total points, 196=Total sets exact, 202=Set N winner,
// 203=Set N points handicap, 204=Set N total points, 314=Total sets O/U.
// Confirmé via probe SportyBet 2026-08-14 : sr:sport:20 retourne 50 matchs TT.
// Handball : IDs presents sur l'API (verifies sur un event reel le 2026-11-13) :
// 1=1X2, 10=Double Chance, 16=Handicap asiatique, 18=Total buts, 26=Pair/Impair.
const MARKET_IDS_HANDBALL = '1,10,16,18,26';
export const SB_MARKET_IDS = { football: MARKET_IDS_FOOTBALL, tennis: MARKET_IDS_TENNIS, basket: MARKET_IDS_BASKET, hockey: MARKET_IDS_HOCKEY, volleyball: MARKET_IDS_VOLLEYBALL, table_tennis: '186,187,237,238,19,20,245,246,247,248', handball: MARKET_IDS_HANDBALL };

// Rotation d'user-agents pour eviter les 403 Cloudflare rate-limit.
// Diag 5books tennis a montre : Chrome 151 marche, autres UAs parfois bloques.
const UAS = [
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/151.0.0.0 Safari/537.36',
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Safari/605.1.15',
  'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/119.0.0.0 Safari/537.36',
];
let uaCursor = 0;

// Relais (20/11/2026) : SportyBet refuse l'adresse de certains hébergeurs (403 sur toute
// requête). La lecture passe alors par l'application (fonction sportyRelay, même clé que
// l'envoi des opportunités), dans la limite d'un quota journalier (SB_RELAY_DAILY_MAX,
// 0 = relais coupé).
const RELAY_URL = (process.env.WEBHOOK_URL || '').replace(/\/functions\/[^/?]+.*$/, '/functions/sportyRelay');
const RELAY_DAILY_MAX = Number(process.env.SB_RELAY_DAILY_MAX || 0);
let blockedUntil = 0, relayDay = '', relayCount = 0, relayFails = 0;

// Coalesce simultaneous event reads into one application invocation per 50 URLs.
// The relay still fetches each LIVE event with productId=1; never use prematch odds.
const relayQueue = new Map();
let relayTimer = null, relayCooldownUntil = 0;
async function flushRelay() {
  relayTimer = null;
  const queued = [...relayQueue.values()];
  relayQueue.clear();
  for (let i = 0; i < queued.length; i += 50) {
    const batch = queued.slice(i, i + 50);
    if (Date.now() < relayCooldownUntil || relayCount >= RELAY_DAILY_MAX) {
      for (const item of batch) item.resolve(null);
      continue;
    }
    relayCount++;
    try {
      const res = await fetch(RELAY_URL, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-webhook-secret': process.env.WEBHOOK_SECRET || '' },
        body: JSON.stringify({ urls: batch.map((item) => item.url) }),
        signal: AbortSignal.timeout(145000),
      });
      if (res.status === 429) relayCooldownUntil = Date.now() + Math.max(60000, Number(res.headers.get('retry-after') || 60) * 1000);
      const result = res.ok ? await res.json() : null;
      const byUrl = new Map((result?.results || []).map((item) => [item.url, item]));
      for (const item of batch) {
        const value = byUrl.get(item.url);
        item.resolve(value?.status >= 200 && value.status < 300 ? value.data : null);
      }
      if (!res.ok && relayFails++ < 6) console.log('[sportybet] relais batch status=' + res.status);
    } catch {
      for (const item of batch) item.resolve(null);
    }
  }
}
async function sbRelay(url, timeoutMs) {
  const day = new Date().toISOString().slice(0, 10);
  if (day !== relayDay) { relayDay = day; relayCount = 0; }
  if (!RELAY_URL || relayCount >= RELAY_DAILY_MAX || Date.now() < relayCooldownUntil) return null;
  const key = url.replace(/([?&])_t=[^&]*&?/, '$1').replace(/[?&]$/, '');
  if (relayQueue.has(key)) return relayQueue.get(key).promise;
  let resolve;
  const promise = new Promise((done) => { resolve = done; });
  relayQueue.set(key, { url, resolve, promise });
  if (!relayTimer) relayTimer = setTimeout(flushRelay, 10);
  return promise;
}

async function sbFetch(url, timeoutMs = 20_000) {
  if (Date.now() < blockedUntil) return sbRelay(url, timeoutMs);
  // 3 tentatives avec UAs differents pour bypass rate-limit transitoire.
  for (let attempt = 0; attempt < 3; attempt++) {
    const ua = UAS[(uaCursor + attempt) % UAS.length];
    try {
      const res = await fetch(url, {
        headers: { ...HDR, 'User-Agent': ua },
        signal: AbortSignal.timeout(timeoutMs),
      });
      if (res.ok) {
        uaCursor = (uaCursor + attempt) % UAS.length;
        return res.json();
      }
      if (res.status === 403 && attempt < 2) {
        await new Promise((r) => setTimeout(r, 500 * (attempt + 1)));
        continue; // retry avec autre UA
      }
      if (res.status === 403) {
        if (!blockedUntil) console.log(`[sportybet] adresse refusée (403) → relais ${RELAY_DAILY_MAX ? 'activé' : 'coupé'}`);
        blockedUntil = Date.now() + 30 * 60_000;
        return sbRelay(url, timeoutMs);
      }
      console.log(`[sportybet] ${url.split('?')[0].split('/').pop()} status=${res.status} (attempt ${attempt + 1})`);
      return null;
    } catch (e) {
      if (attempt >= 2) {
        console.log(`[sportybet] ${url.split('?')[0].split('/').pop()} err=${e.message}`);
        return null;
      }
      await new Promise((r) => setTimeout(r, 500));
    }
  }
  return null;
}

// pcUpcomingEvents attend option + sortOption + timeline entier. `todayGames`
// et `timeline=8.4` (décimal) provoquent HTTP 422 en Nigeria. Params minimaux
// validés : sportId + option=1 + timeline=24 + sortOption=SORT_BY_DEFAULT.
export async function sbFetchUpcoming({ pageNum = 1, pageSize = 100, sport = 'football' } = {}) {
  const ts = Date.now();
  const sid = SB_SPORT_IDS[sport];
  const mids = SB_MARKET_IDS[sport];
  if (!sid) return null;
  const url = `${BASE}/api/ng/factsCenter/pcUpcomingEvents?sportId=${encodeURIComponent(sid)}&marketId=${encodeURIComponent(mids)}&pageSize=${pageSize}&pageNum=${pageNum}&option=1&timeline=24&sortOption=SORT_BY_DEFAULT&_t=${ts}`;
  return sbFetch(url);
}

export async function sbFetchLive(sport = 'football') {
  const ts = Date.now();
  const sid = SB_SPORT_IDS[sport];
  if (!sid) return null;
  const url = `${BASE}/api/ng/factsCenter/liveOrPrematchEvents?sportId=${encodeURIComponent(sid)}&_t=${ts}`;
  return sbFetch(url);
}

// Refresh cotes fraîches d'un match — utilisé au confirm live + prématch noCache.
// productId=1 = LIVE, productId=3 = PREMATCH. Confondre les 2 renvoie 0 markets.
// Découvert 2026-08-02 via probe-live-dump : SB live avec productId=3 = 0 markets
// → confirm fallback silencieusement sur markets stale du listMatches (fake arbs).
export async function sbFetchEvent(matchId, { live = false } = {}) {
  const ts = Date.now();
  const productId = live ? 1 : 3;
  const url = `${BASE}/api/ng/factsCenter/event?eventId=${encodeURIComponent(matchId)}&productId=${productId}&_t=${ts}`;
  return sbFetch(url, 15_000);
}

// Filtre matchs virtuels/e-sport (rare sur SportyBet mais on couvre).
export const isVirtual = (s) => /\bcyber|esoccer|e-?soccer|virtual|simulated|\bsrl\b|\bfifa\b|\besport|\begt\b|\(sim\)|\bsim\b|\bvfl\b/i.test(s || '');
