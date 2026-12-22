import { API_BASE, ORIGIN, UA, PLATFORM, WIN_SID } from './api.js';

async function winGetMany(sportId, offset, { live = false } = {}) {
  const now = Math.floor(Date.now() / 1000);
  const body = live
    // Fenetre LIVE stricte : uniquement les matchs deja commences (pas +600s).
    // La fenetre "future" incluait des matchs pre-kickoff avec cotes pre-match.
    ? { sportId, isLive: true, startAtFrom: now - 4 * 3600, startAtTo: now, limit: 200, offset, l: 'en-001', p: PLATFORM }
    // 30/09/2026 : la fenêtre partait d'une heure AVANT maintenant → des matchs
    // déjà en cours, avec leurs cotes live, passaient pour du pré-match et
    // créaient de faux surebets à 40-48 % (totaux par équipe hockey).
    : { sportId, startAtFrom: now + 60, startAtTo: now + 3 * 86400, limit: 1000, offset, l: 'en-001', p: PLATFORM };
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), 12_000);
  try {
    const res = await fetch(`${API_BASE}/matches/get-many`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: ORIGIN, Referer: `${ORIGIN}/`, 'User-Agent': UA },
      body: JSON.stringify(body),
      signal: ctrl.signal,
    });
    const data = res.ok ? await res.json() : null;
    return data?.result?.items || [];
  } finally { clearTimeout(t); }
}

function toMatch(m) {
  const home = m.homeTeam?.name || m.competitors?.[0]?.name || m.team1?.name;
  const away = m.awayTeam?.name || m.competitors?.[1]?.name || m.team2?.name;
  const startRaw = m.startAt || m.startsAt || m.startTime;
  let start = null;
  if (startRaw) start = typeof startRaw === 'number' ? (startRaw < 1e12 ? startRaw * 1000 : startRaw) : new Date(startRaw).getTime();
  const hs = m.homeTeam?.score ?? m.competitors?.[0]?.score ?? m.team1?.score ?? null;
  const as = m.awayTeam?.score ?? m.competitors?.[1]?.score ?? m.team2?.score ?? null;
  const score = (hs != null && as != null) ? `${hs}-${as}` : (m.score || null);
  const minute = m.matchTime ?? m.minute ?? m.currentMinute ?? null;
  const period = m.matchStatus ?? m.status ?? m.period ?? null;
  return {
    id: m.id, home, away,
    league: m.tournament?.name || m.league?.name || m.category?.slug || '',
    start,
    live: { score, minute: Number.isFinite(minute) ? minute : null, period },
  };
}

// Cybertennis 1win : les avatars pro sont notes "Rafael Nadal (Bug)",
// "Jannik Sinner (1nter1um)", "Andy Murray (Abbat)". Le "(pseudo)" apres le
// nom = joueur de simulation, PAS le vrai pro. Sport 33 melange vrai tennis
// ATP/WTA + cybertennis → filtrer par presence de parenthese avec pseudo.
const isCyberTennisAvatar = (name) => /\s\([A-Za-z0-9_]{3,}\)$/.test(String(name || '').trim());

// 1win étiquette chaque match : service = LIVE ou PREMATCH. Son API renvoie les
// deux dans la même liste, quel que soit le filtre demandé : on trie ici.
const isLiveItem = (m) => String(m?.service || '').toUpperCase() === 'LIVE';

const isReal = (m) => m.id && m.home && m.away
  && !/\(v\)/i.test(m.home) && !/\(v\)/i.test(m.away)
  && !/replay/i.test(m.home) && !/replay/i.test(m.away)
  && !isCyberTennisAvatar(m.home) && !isCyberTennisAvatar(m.away)
  && !/\bsrl\b|simulated|\besoccer\b|e-?soccer|cyber|\bvirtual\b|\be-?sports?\b|\be-?replays?\b|\(e\)|\bfifa\b|\bpes\b/i.test(`${m.home} ${m.away} ${m.league || ''}`);

function sportIdsFor(sport) {
  const sid = WIN_SID[sport];
  return sid ? [sid] : [];
}

export async function listPrematch(sport = 'football') {
  const sids = sportIdsFor(sport);
  if (!sids.length) return [];
  const raw = [];
  for (const sid of sids) {
    for (let page = 0; page < 3; page++) {
      const items = await winGetMany(sid, page * 1000);
      raw.push(...items);
      if (items.length < 1000) break;
    }
  }
  const out = new Map();
  const soon = Date.now() + 60_000;
  for (const m of raw.filter((x) => !isLiveItem(x)).map(toMatch).filter(isReal)) {
    if (m.start && m.start <= soon) continue; // déjà commencé = pas du pré-match
    if (!out.has(m.id)) out.set(m.id, m);
  }
  return [...out.values()];
}

export async function listLive(sport = 'football') {
  const sids = sportIdsFor(sport);
  if (!sids.length) return [];
  const raw = [];
  for (const sid of sids) {
    const items = await winGetMany(sid, 0, { live: true });
    raw.push(...items);
  }
  const out = new Map();
  const tagged = raw.some((x) => x?.service);
  for (const m of raw.filter((x) => !tagged || isLiveItem(x)).map(toMatch).filter(isReal)) {
    if (m.start && m.start > Date.now()) continue; // pas encore commencé = pas du direct
    if (!out.has(m.id)) out.set(m.id, m);
  }
  return [...out.values()];
}
