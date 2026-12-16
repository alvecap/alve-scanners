// SportCash (LONACI, Cote d'Ivoire) — plateforme Contogioco / XSportDatastore.
// API publique, anonyme, joignable en direct depuis les runners GitHub
// (verifie le 08/12/2026 : HTTP 200, 650 Ko sur une competition).
//   getMenuPrematch   -> sports > competitions (id, idc, ids)
//   getTorneoCentrale -> matchs ET marches d'une competition, en un appel
// Convention : cotes en centiemes (q = 194 -> 1.94), horaires UTC
// « YYYYMMDD HH:mm:ss ». Aucun compte, aucun jeton.
const BASE = 'https://sportcash.ci/XSportDatastore';
// L'API exige ses parametres dans cet ordre et attend « hash= » vide.
const QS = 'systemCode=SPORTCASH&lingua=FR&hash=';

const HDR = {
  'user-agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/156.0.0.0 Safari/537.36',
  accept: 'application/json, text/plain, */*',
  'accept-language': 'fr-FR,fr;q=0.9',
  referer: 'https://sportcash.ci/sport',
};

// Le site renvoie parfois une page HTML (anti-flood) a la place du JSON. On
// retente une fois apres une pause courte : perdre une competition pour le
// cycle entier coute beaucoup plus que 700 ms d'attente.
async function scGet(path, params = '', timeoutMs = 15000, attempt = 0) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetch(`${BASE}/${path}?${QS}${params}`, { headers: HDR, signal: ctrl.signal });
    const text = await res.text();
    if (res.ok && text.charCodeAt(0) === 123 /* { */) return JSON.parse(text);
    if (attempt < 1) {
      await new Promise((r) => setTimeout(r, 700));
      return scGet(path, params, timeoutMs, attempt + 1);
    }
    throw new Error(`SportCash ${path} — ${res.status || 'reponse non JSON'}`);
  } finally {
    clearTimeout(timer);
  }
}

export const scMenu = (timeoutMs = 20000) => scGet('getMenuPrematch', '', timeoutMs);

// « idAggregata=1 » = palinsesto central (le seul publie par ce book).
export const scTournament = (sportId, categoryId, tournamentId, timeoutMs = 15000) =>
  scGet(
    'getTorneoCentrale',
    `&sportId=${sportId}&categoryId=${categoryId}&tournamentId=${tournamentId}&idAggregata=1`,
    timeoutMs,
  );

// Tous les marches d'UN match, relus a la demande : sert a CONFIRMER une jambe
// juste avant de l'envoyer (getEvento?pal=<palinsesto>&avv=<match>).
export const scEvento = (pal, avv, timeoutMs = 15000) =>
  scGet('getEvento', `&pal=${pal}&avv=${avv}&idAggregata=1&isLive=false`, timeoutMs);
