// Veilleur du football virtuel : lit l'etat des matchs toutes les 2 secondes
// et appelle l'application des qu'un match entre en seconde periode.
// Aucune analyse ici : les cotes sont lues et la decision est prise cote app.
import crypto from "node:crypto";

const APP = process.env.APP_URL;
const SECRET = process.env.CRON_SECRET;
const COOKIE = process.env.VIRTUAL_COOKIE || "";
const XHD = process.env.VIRTUAL_XHD || "";
const POLL_MS = Number(process.env.POLL_MS || 2000);
const TICK_MS = Number(process.env.TICK_MS || 10000);
const PLAN_MS = Number(process.env.PLAN_MS || 20000);
const MINUTES = Number(process.env.DURATION_MINUTES || 15);

const BOOK = "https://1xbet.cg/cyber-api/mainfeedlive/web/cyber/v1";
const H = {
  accept: "application/json, text/plain, */*",
  "user-agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/146.0.0.0 Safari/537.36",
  "x-app-n": "__CYBER_APP__",
  "x-requested-with": "XMLHttpRequest",
  "x-svc-source": "__CYBER_APP__",
  "x-hd": XHD,
  cookie: COOKIE,
  referer: "https://1xbet.cg/fr/live/cyber-football",
};

const holder = crypto.randomUUID();
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const log = (...a) => console.log(new Date().toISOString().slice(11, 19), ...a);

async function stateOf(id) {
  const url = BOOK + "/statistic?country=93&gameId=" + id + "&gr=1877&lng=fr&ref=1";
  const res = await fetch(url, { headers: H, signal: AbortSignal.timeout(8000) }).catch(() => null);
  if (!res || !res.ok) return null;
  const text = await res.text().catch(() => "");
  if (!text.trim()) return { started: true, finished: true, minute: 99, score: "" };
  let d = null;
  try { d = JSON.parse(text); } catch { return null; }
  const line = String(d.statusLineStr || "").toLowerCase();
  const started = !(line.includes("debut") || line.includes("dans"));
  const finished = line.includes("termine");
  const found = line.match(/(\d+)\s*min/);
  const minute = found ? parseInt(found[1], 10) : Math.floor(Number(d.timer && d.timer.timeSec || 0) / 60);
  const detail = d.fullScoreDetail || {};
  const a = detail.scoreOpp1 != null ? detail.scoreOpp1 : d.scoreOpp1;
  const b = detail.scoreOpp2 != null ? detail.scoreOpp2 : d.scoreOpp2;
  const score = a != null && b != null ? a + "-" + b : String(d.fullScore || "");
  return { started, finished, minute, score };
}

async function call(payload) {
  const res = await fetch(APP + "/functions/virtualLiveTick", {
    method: "POST",
    headers: { "content-type": "application/json", "x-cron-secret": SECRET },
    body: JSON.stringify(payload),
    signal: AbortSignal.timeout(25000),
  }).catch(() => null);
  if (!res || !res.ok) return null;
  return res.json().catch(() => null);
}

async function main() {
  const end = Date.now() + MINUTES * 60000;
  const watch = new Map();
  let plan = [];
  let leader = false;
  let lastPlan = 0;
  let ticks = 0;

  while (Date.now() < end) {
    if (Date.now() - lastPlan > PLAN_MS) {
      const p = await call({ action: "plan", holder });
      leader = !!(p && p.leader);
      plan = p && Array.isArray(p.matches) ? p.matches : [];
      lastPlan = Date.now();
      if (leader) log("plan :", plan.length, "match(s)");
      else log("second veilleur - j'attends mon tour");
    }
    if (!leader) { await sleep(8000); continue; }

    const ids = new Set(plan.map((m) => Number(m.match_id)));
    for (const id of [...watch.keys()]) if (!ids.has(id)) watch.delete(id);

    const batch = [];
    for (const m of plan) {
      const id = Number(m.match_id);
      const st = await stateOf(id);
      if (!st) continue;
      if (st.finished || (st.started && st.minute >= 95)) { watch.delete(id); continue; }
      if (!st.started || st.minute < 60) {
        watch.set(id, { score: st.score || "", lastTick: 0 });
        continue;
      }
      const prev = watch.get(id) || { score: "", lastTick: 0 };
      const changed = !!st.score && !!prev.score && st.score !== prev.score;
      const due = Date.now() - prev.lastTick >= TICK_MS;
      const send = changed || due;
      watch.set(id, { score: st.score || prev.score, lastTick: send ? Date.now() : prev.lastTick });
      if (send) batch.push({ match_id: id, minute: st.minute, score: st.score || prev.score });
    }

    if (batch.length) {
      const r = await call({ action: "tick", matches: batch });
      ticks++;
      const made = ((r && r.results) || []).filter((x) => x && x.bet);
      if (made.length) log("PARI", made.map((x) => x.bet.selection + " @" + x.bet.odd).join(" | "));
    }

    await sleep(POLL_MS);
  }
  log("fin du creneau -", ticks, "releves");
}

main().catch((e) => { console.error(e); process.exit(1); });
