// Parseur SportCash — palinsesto central : SIX marches par match, pas un de plus.
// Codes verifies le 08/12/2026 sur 173 matchs reels :
//   cs 3    FINAL                -> ce 1 = domicile, 2 = nul, 3 = exterieur
//   cs 15   DOUBLE CHANCE        -> ce 1 = 1X   (ce 2 = exterieur, deja en 1X2)
//   cs 16   DOUBLE CHANCE        -> ce 2 = X2   (ce 1 = domicile)
//   cs 17   DOUBLE CHANCE        -> ce 2 = 12   (ce 1 = exterieur)
//   cs 18   BOTH TEAMS TO SCORE  -> ce 1 = oui, ce 2 = non
// Chaque double chance recoupe exactement les cotes 1X2 du meme match
// (1X = 1/(1/o1+1/oX), X2 = 1/(1/oX+1/o2), 12 = 1/(1/o1+1/o2)).
//
// VOLONTAIREMENT NON BRANCHE : cs 7989 « TOTAL GOALS ». L'API ne transmet pas
// la ligne de facon verifiable — le champ `h` reste a 250 sur tous les matchs
// alors que les cotes correspondent a des lignes differentes selon l'affiche
// (1.68/2.15 sur une rencontre equilibree, 1.27/3.95 sur un gros favori).
// Une ligne devinee fabriquerait de faux surebets : on ne compare pas ce marche.
const num = (q) => {
  const v = Number(q) / 100;
  return Number.isFinite(v) && v > 1.01 ? v : null;
};

function put(odds, key, value, ev, market, sel) {
  if (value == null || odds[key] != null) return;
  odds[key] = value;
  if (!odds._ids) odds._ids = {};
  odds._ids[key] = {
    match_id: String(ev?.a ?? ''),
    sub_type_id: String(market?.cs ?? ''),
    outcome_id: sel?.ce != null ? String(sel.ce) : null,
    special_bet_value: null,
    market_name_native: String(market?.d || ''),
    selection_name_native: String(key),
    market_path_native: null,
  };
}

export function scFlatOdds(ev) {
  const odds = {};
  const byCode = new Map();
  for (const m of ev?.scs || []) if (!byCode.has(m.cs)) byCode.set(m.cs, m);

  // CONTROLE D'INTEGRITE : un bookmaker ne vend jamais un marche dont la somme
  // des probabilites est inferieure a 1 — il perdrait sur toutes les issues.
  // Mesure du 16/12/2026 sur ce book : "les deux equipes marquent" servi a
  // 3.64 / 1.63 (somme 0.888) sur Real Avila - Real Madrid alors que le site
  // affichait 1.89 / 1.75 (somme 1.10). La paire fabriquait un faux surebet a
  // +11 %. Une valeur incoherente est donc ecartee a la source.
  const sane = (prices) => {
    const ok = prices.filter((v) => v != null);
    if (ok.length < 2) return true;
    return ok.reduce((s, v) => s + 1 / v, 0) >= 1;
  };

  const final = byCode.get(3);
  if (final) {
    const s = final.eqs || [];
    const p1 = num(s[0]?.q), px = num(s[1]?.q), p2 = num(s[2]?.q);
    if (sane([p1, px, p2])) {
      put(odds, 'match_1', p1, ev, final, s[0]);
      put(odds, 'match_X', px, ev, final, s[1]);
      put(odds, 'match_2', p2, ev, final, s[2]);
    }
  }

  const dc1x = byCode.get(15);
  if (dc1x) put(odds, 'dc_1X', num(dc1x.eqs?.[0]?.q), ev, dc1x, dc1x.eqs?.[0]);

  const dcx2 = byCode.get(16);
  if (dcx2) put(odds, 'dc_X2', num(dcx2.eqs?.[1]?.q), ev, dcx2, dcx2.eqs?.[1]);

  const dc12 = byCode.get(17);
  if (dc12) put(odds, 'dc_12', num(dc12.eqs?.[1]?.q), ev, dc12, dc12.eqs?.[1]);

  const btts = byCode.get(18);
  if (btts) {
    const yes = num(btts.eqs?.[0]?.q);
    const no = num(btts.eqs?.[1]?.q);
    if (sane([yes, no])) {
      put(odds, 'btts_yes', yes, ev, btts, btts.eqs?.[0]);
      put(odds, 'btts_no', no, ev, btts, btts.eqs?.[1]);
    }
  }

  return odds;
}
