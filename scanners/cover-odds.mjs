// ═══════════════════════════════════════════════════════════════════
// RELEVÉ DES COTES 1WIN / BETPAWA / CONGOBET — couverture de scores.
//
// 1. Demande à l'application les matchs à relever (les prochaines heures).
// 2. Va chercher les marchés de ces matchs chez les trois bookmakers.
// 3. Renvoie chaque match à coverOddsIngest, qui traduit les marchés dans le
//    vocabulaire du plan de couverture et garde la meilleure cote.
//
// Aucune traduction de marché ici : le collecteur envoie le libellé du marché,
// le libellé de la sélection et la cote. Tout le reste se passe côté app.
// ═══════════════════════════════════════════════════════════════════
import WebSocket from "ws";

const APP = process.env.APP_URL || "https://al-ve-pro.base44.app";
const SECRET = process.env.WEBHOOK_SECRET || "";
const MAX_MATCHES = Number(process.env.MAX_MATCHES || 40);
const HOURS = Number(process.env.HORIZON_HOURS || 6);

const UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/151.0.0.0 Safari/537.36";
const ONEWIN_PLATFORM = "44ba10e5-7df2-47ab-a44d-dc93803c7a6e";
const CONGO_API = "https://hg-event-api-prod.sporty-tech.net/api/";
const PAWA_HOST = "https://cg.betpawa.com";

// On ne transporte que les marchés qui peuvent entrer dans un plan de
// couverture : le reste (corners, cartons, joueurs) n'a aucune chance d'être
// utilisé et alourdirait l'envoi.
const KEEP = /(resultat|1x2|double chance|marquent|buts|handicap|ecart|pair|impair|rembourse|total|score exact|over|under)/i;

const norm = (s) => String(s == null ? "" : s).toLowerCase()
  .normalize("NFD").replace(/[\u0300-\u036f]/g, "")
  .replace(/\b(fc|cf|sc|ac|afc|cd|ec|sd|club)\b/g, " ")
  .replace(/[^a-z0-9 ]/g, " ").replace(/\s+/g, " ").trim();

const tokens = (s) => new Set(norm(s).split(" ").filter((w) => w.length >= 3));

function overlap(a, b) {
  const A = tokens(a), B = tokens(b);
  if (!A.size || !B.size) return 0;
  let n = 0;
  for (const w of A) if (B.has(w)) n++;
  return n / Math.min(A.size, B.size);
}

// Même match = équipes qui se recoupent et coup d'envoi à moins de 3 h.
function sameMatch(t, home, away, startS) {
  const direct = (overlap(home, t.home) + overlap(away, t.away)) / 2;
  const inverse = (overlap(home, t.away) + overlap(away, t.home)) / 2;
  const score = Math.max(direct, inverse);
  if (score < 0.6) return 0;
  if (t.kickoff_ts && startS && Math.abs(startS - t.kickoff_ts) > 3 * 3600) return 0;
  return score;
}

async function api(path, body) {
  const r = await fetch(APP + path, {
    method: "POST",
    headers: { "content-type": "application/json", "x-cron-secret": SECRET },
    body: JSON.stringify(body || {}),
  });
  const txt = await r.text();
  try { return JSON.parse(txt); } catch (_e) { return { error: txt.slice(0, 300) }; }
}

async function getJson(url, headers, timeout) {
  try {
    const r = await fetch(url, { headers, signal: AbortSignal.timeout(timeout || 25000) });
    if (!r.ok) return null;
    return await r.json();
  } catch (_e) { return null; }
}

async function send(target, book, event, home, away, sels) {
  if (!sels.length) return 0;
  const res = await api("/functions/coverOddsIngest", {
    match_id: target.match_id, book, event: String(event), home, away, sels,
  });
  const keys = res && res.keys != null ? res.keys : 0;
  console.log("[" + book + "] " + target.home + " - " + target.away + " : " + sels.length + " cotes → " + keys + " marchés" + (keys ? "" : " (aucun marché reconnu)"));
  return keys;
}

// ─────────────────────────── CONGOBET ───────────────────────────
async function collectCongobet(targets) {
  const headers = { accept: "application/json", origin: "https://www.congobet.net", referer: "https://www.congobet.net/sports", "user-agent": UA };
  const events = [];
  for (let p = 0; p < 30; p++) {
    const page = await getJson(CONGO_API + "events/sports?offset=" + p * 30 + "&length=30", headers);
    if (!Array.isArray(page) || !page.length) break;
    events.push(...page);
  }
  const football = events.filter((e) => String(e.categoryPath || "").startsWith("/101"));
  let done = 0;
  for (const t of targets) {
    let best = null;
    for (const e of football) {
      const start = e.expectedStart ? new Date(e.expectedStart).getTime() / 1000 : null;
      const s = sameMatch(t, e.homeTeamName, e.awayTeamName, start);
      if (s && (!best || s > best.s)) best = { s, e };
    }
    if (!best) continue;
    const d = await getJson(CONGO_API + "events/" + best.e.id, headers);
    const sels = [];
    for (const bt of (d && d.eventBetTypes) || []) {
      if (!KEEP.test(bt.name || "")) continue;
      for (const it of bt.eventBetTypeItems || []) {
        if (it.active === false || it.bettingAllowed === false) continue;
        const o = Number(it.odds);
        if (!isFinite(o) || o <= 1) continue;
        sels.push({ g: bt.name, n: it.shortName, o, sid: it.id });
      }
    }
    await send(t, "congobet", best.e.id, best.e.homeTeamName, best.e.awayTeamName, sels.slice(0, 900));
    done++;
  }
  return done + " match(s)";
}

// ─────────────────────────── BETPAWA ───────────────────────────
async function collectBetpawa(targets) {
  const headers = {
    accept: "application/json", "accept-language": "fr-FR,fr;q=0.9", devicetype: "web",
    origin: PAWA_HOST, referer: PAWA_HOST + "/", "user-agent": UA,
    "x-pawa-brand": "betpawa-congobrazzaville", "x-pawa-language": "fr", cookie: "bp_country=CG",
  };
  const events = [];
  for (let skip = 0; skip < 600; skip += 100) {
    const q = { queries: [{ query: { eventType: "UPCOMING", categories: ["2"], hasOdds: true }, take: 100, skip }] };
    const d = await getJson(PAWA_HOST + "/api/sportsbook/v4/events/lists/by-queries?q=" + encodeURIComponent(JSON.stringify(q)), headers);
    const arr = (d && d.responses && d.responses[0] && d.responses[0].responses) || [];
    if (!arr.length) break;
    events.push(...arr);
    if (arr.length < 100) break;
  }
  let done = 0;
  for (const t of targets) {
    let best = null;
    for (const e of events) {
      const home = (e.participants || []).find((p) => p.position === 1);
      const away = (e.participants || []).find((p) => p.position === 2);
      if (!home || !away) continue;
      const start = e.startTime ? new Date(e.startTime).getTime() / 1000 : null;
      const s = sameMatch(t, home.name, away.name, start);
      if (s && (!best || s > best.s)) best = { s, e, home: home.name, away: away.name };
    }
    if (!best) continue;
    const d = await getJson(PAWA_HOST + "/api/sportsbook/v4/events/" + best.e.id, headers);
    const sels = [];
    for (const m of (d && d.markets) || []) {
      const g = (m.marketType && (m.marketType.displayName || m.marketType.name)) || "";
      if (!KEEP.test(g)) continue;
      for (const row of m.row || []) {
        for (const p of row.prices || []) {
          if (p.suspended) continue;
          const o = Number(p.odds);
          if (!isFinite(o) || o <= 1) continue;
          sels.push({ g, n: p.name, o, h: p.handicap != null && p.handicap !== "" ? Number(p.handicap) : null, sid: p.id });
        }
      }
    }
    await send(t, "betpawa", best.e.id, best.home, best.away, sels.slice(0, 900));
    done++;
  }
  return done + " match(s)";
}

// ──────────────────────────── 1WIN ────────────────────────────
async function onewinEvents() {
  const items = [];
  for (let off = 0; off < 3000; off += 100) {
    const d = await fetch("https://api-gateway.top-parser.com/matches/get-many", {
      method: "POST",
      headers: { "Content-Type": "application/json", Origin: "https://1win.ng", Referer: "https://1win.ng/", "User-Agent": UA },
      body: JSON.stringify({ sportId: 18, isLive: false, limit: 100, offset: off, l: "fr-CI", p: ONEWIN_PLATFORM }),
      signal: AbortSignal.timeout(25000),
    }).then((r) => r.json()).catch(() => null);
    const arr = (d && d.result && d.result.items) || [];
    if (!arr.length) break;
    items.push(...arr);
    if (arr.length < 100) break;
  }
  return items;
}

// Les cotes 1win n'arrivent que par WebSocket : on s'abonne une seule fois
// pour tous les matchs retenus, puis on attend le silence du flux.
function onewinOdds(ids) {
  return new Promise((resolve) => {
    const groups = {};
    if (!ids.length) { resolve(groups); return; }
    let ws;
    try {
      ws = new WebSocket("wss://api-gateway.top-parser.com/push-server-v2/?Language=fr-CI&externalPartnerId=" + ONEWIN_PLATFORM + "&EIO=4&transport=websocket");
    } catch (_e) { resolve(groups); return; }

    let phase = 0, lastUpdate = Date.now(), started = false;
    const finish = () => {
      clearTimeout(hard);
      if (watchdog) clearInterval(watchdog);
      try { ws.close(); } catch (_e) {}
      resolve(groups);
    };
    const hard = setTimeout(finish, 45000);
    const watchdog = setInterval(() => {
      if (started && Date.now() - lastUpdate > 7000) finish();
    }, 1000);

    ws.onmessage = (event) => {
      const msg = typeof event.data === "string" ? event.data : "";
      if (msg.startsWith("0") && phase === 0) { ws.send("40"); phase = 1; return; }
      if (msg.startsWith("40") && phase <= 1) {
        phase = 2;
        ws.send("42" + JSON.stringify(["subscribe", { messageType: "subscribe-match-odds", data: { matchIds: ids, isBaseOddsGroups: false } }]));
        return;
      }
      if (msg === "2") { ws.send("3"); return; }
      if (!msg.startsWith("42")) return;
      try {
        const payload = JSON.parse(msg.slice(2));
        const body = Array.isArray(payload) ? payload[1] : null;
        if (!body || !String(body.messageType || "").startsWith("match-odds")) return;
        const id = Number(body.data && body.data.matchId);
        if (ids.indexOf(id) < 0) return;
        groups[id] = groups[id] || {};
        for (const g of (body.data && body.data.oddsGroups) || []) {
          if (!g || !g.name || !Array.isArray(g.oddsList) || !g.oddsList.length) continue;
          const byId = new Map((groups[id][g.name] || []).map((o) => [String(o.id), o]));
          for (const o of g.oddsList) byId.set(String(o.id), o);
          groups[id][g.name] = Array.from(byId.values());
        }
        started = true;
        lastUpdate = Date.now();
      } catch (_e) {}
    };
    ws.onerror = finish;
    ws.onclose = finish;
  });
}

async function collectOnewin(targets) {
  const events = await onewinEvents();
  const pairs = [];
  for (const t of targets) {
    let best = null;
    for (const e of events) {
      const home = e.homeTeam && e.homeTeam.name;
      const away = e.awayTeam && e.awayTeam.name;
      if (!home || !away) continue;
      const s = sameMatch(t, home, away, e.startAt);
      if (s && (!best || s > best.s)) best = { s, e, home, away };
    }
    if (best && !pairs.some((p) => p.e.id === best.e.id)) pairs.push({ t, ...best });
  }
  if (!pairs.length) return "0 match(s)";

  const groups = await onewinOdds(pairs.map((p) => p.e.id));
  let done = 0;
  for (const p of pairs) {
    const gr = groups[p.e.id] || {};
    const sels = [];
    for (const name of Object.keys(gr)) {
      if (!KEEP.test(name)) continue;
      for (const o of gr[name]) {
        if (Number(o.status) !== 1) continue;
        const odd = Number(o.cf);
        if (!isFinite(odd) || odd <= 1) continue;
        sels.push({ g: name, n: o.name, o: odd, h: o.vars && o.vars.v1 != null && o.vars.v1 !== "" ? Number(o.vars.v1) : null, oc: o.outcome || "", sid: o.id });
      }
    }
    await send(p.t, "onewin", p.e.id, p.home, p.away, sels.slice(0, 900));
    done++;
  }
  return done + " match(s)";
}

// ─────────────────────────── PROGRAMME ───────────────────────────
// Un seul passage ne suffit pas : les cotes bougent et les matchs du jour
// entrent dans la fenêtre au fil des heures. Le job tourne donc en boucle
// (RUN_HOURS) et refait un relevé toutes les LOOP_MINUTES.
const LOOP_MINUTES = Number(process.env.LOOP_MINUTES || 0);
const RUN_HOURS = Number(process.env.RUN_HOURS || 0);

if (!SECRET) {
  console.error("[cover-odds] WEBHOOK_SECRET absent : rien à faire");
  process.exit(1);
}

async function pass() {
  const started = Date.now();
  const targetRes = await api("/functions/coverOddsTargets", { hours: HOURS, limit: MAX_MATCHES });
  const targets = (targetRes && targetRes.matches) || [];
  console.log("[cover-odds] " + targets.length + " match(s) à relever sur " + HOURS + " h");
  if (!targets.length) return;

  const results = {};
  for (const entry of [["congobet", collectCongobet], ["betpawa", collectBetpawa], ["onewin", collectOnewin]]) {
    const name = entry[0];
    try {
      results[name] = await entry[1](targets);
    } catch (e) {
      results[name] = "erreur : " + (e && e.message ? e.message : String(e));
    }
    console.log("[cover-odds] " + name + " → " + results[name]);
  }
  console.log("[cover-odds] passage terminé en " + Math.round((Date.now() - started) / 1000) + "s");
}

if (!LOOP_MINUTES || !RUN_HOURS) {
  await pass();
  process.exit(0);
}

const deadline = Date.now() + RUN_HOURS * 3600 * 1000;
while (Date.now() < deadline) {
  try {
    await pass();
  } catch (e) {
    console.error("[cover-odds] passage en erreur : " + (e && e.message ? e.message : String(e)));
  }
  if (Date.now() >= deadline) break;
  await new Promise((r) => setTimeout(r, LOOP_MINUTES * 60000));
}
console.log("[cover-odds] boucle terminée");
