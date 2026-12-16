// Listage SportCash : le releve d'une competition rend les matchs ET leurs
// cotes en un seul appel. La liste remplit donc un cache que getOdds relit dans
// le meme cycle — aucun appel supplementaire par match (a la difference des
// books qui exigent une requete par affiche).
import { scMenu, scTournament } from './api.js';
import { scFlatOdds } from './parse.js';

// Pre-match uniquement. Le menu « live » de SportCash resert des affiches a
// venir (lv = false sur les evenements) : s'en servir produirait de fausses
// cotes de direct, donc le book ne participe pas aux cycles live.
const SPORT_IDS = { football: 1 };

// Un releve complet du foot = 131 competitions (~650 Ko chacune). On lit les
// plus fournies d'abord et on s'arrete aux plafonds : au-dela, le cycle coute
// plus de temps et de bande passante qu'il ne rapporte d'opportunites.
const MAX_TOURNAMENTS = 60;
const MAX_MATCHES = 900;
const CONCURRENCY = 6;
const PAUSE_MS = 120;

const SIMULATED_RE = /\b(srl|simulated|esoccer|e-?soccer|e-?football|efootball|cyber|virtual|virtuel)\b/i;

const cache = new Map();

// ⚠️ DUREE DE VIE DU CACHE (16/12/2026) : le cache n'expirait JAMAIS. Un prix lu
// une fois etait resservi a chaque cycle, y compris quand le book l'avait change
// — d'ou des cotes fantomes (Real Avila - Real Madrid : 3.64 servi alors que le
// site affichait 1.89). Au-dela de cette duree, la cote est consideree inconnue :
// le match n'est pas compare tant qu'il n'a pas ete relu.
const CACHE_TTL_MS = 3 * 60 * 1000;

/** Cotes du match, telles que relevees pendant le listage du cycle. */
export function scTakeOdds(id) {
  const e = cache.get(String(id));
  if (!e || Date.now() - e.at > CACHE_TTL_MS) return {};
  return e.odds;
}

/** Palinsesto du match (necessaire pour relire SON evenement a la demande). */
export function scPalOf(id) {
  return cache.get(String(id))?.pal ?? null;
}

/** « 20261209 20:00:00 » (UTC) -> millisecondes. */
function toMs(ts) {
  const m = String(ts || '').match(/^(\d{4})(\d{2})(\d{2})[ T](\d{2}):(\d{2})(?::(\d{2}))?$/);
  if (!m) return null;
  return Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +(m[6] || 0));
}

const label = (dsl, fallback = '') => (dsl ? dsl.FR || dsl.EN || dsl.ORIGINAL_FROM_DB || fallback : fallback);

function tournamentsOf(menu, sportId) {
  const sp = (menu?.sps || []).find((s) => s.id === sportId);
  if (!sp) return [];
  const out = [];
  for (const ct of sp.cts || []) {
    for (const tn of ct.tns || []) {
      if (!(tn.ne > 0)) continue;
      out.push({
        id: tn.id,
        categoryId: tn.idc ?? ct.id,
        sportId: tn.ids ?? sp.id,
        events: tn.ne,
        league: [label(ct.dsl), label(tn.dsl)].filter(Boolean).join(' — '),
      });
    }
  }
  return out.sort((a, b) => b.events - a.events);
}

export async function listSportcash({ sport = 'football', live = false, horizonHours = 72 } = {}) {
  const sportId = SPORT_IDS[sport];
  if (!sportId || live) return [];

  const menu = await scMenu();
  const tours = tournamentsOf(menu, sportId).slice(0, MAX_TOURNAMENTS);
  const maxStart = Date.now() + horizonHours * 3600_000;
  const matches = [];
  const seen = new Set();

  for (let i = 0; i < tours.length && matches.length < MAX_MATCHES; i += CONCURRENCY) {
    const chunk = tours.slice(i, i + CONCURRENCY);
    const results = await Promise.allSettled(
      chunk.map((t) => scTournament(t.sportId, t.categoryId, t.id)),
    );
    results.forEach((r, k) => {
      if (r.status !== 'fulfilled') return;
      const tour = chunk[k];
      for (const ev of r.value?.avs || []) {
        const id = String(ev.a ?? '');
        const raw = label(ev.dsl);
        if (!id || !raw) continue;
        const [home, away] = raw.split(' - ');
        if (!home || !away) continue;
        if (SIMULATED_RE.test(`${raw} ${tour.league}`)) continue;
        const start = toMs(ev.ts);
        if (!start || start > maxStart) continue;
        if (seen.has(id)) continue;
        const odds = scFlatOdds(ev);
        // Un match sans aucun marche mappe n'a rien a comparer.
        if (odds.match_1 == null && odds.dc_1X == null && odds.btts_yes == null) continue;
        seen.add(id);
        cache.set(id, { odds, pal: ev.p, at: Date.now() });
        matches.push({ id, home: home.trim(), away: away.trim(), league: tour.league, start, live: false });
        if (matches.length >= MAX_MATCHES) break;
      }
    });
    if (PAUSE_MS) await new Promise((r) => setTimeout(r, PAUSE_MS));
  }

  return matches;
}
