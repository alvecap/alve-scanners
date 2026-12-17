// ═══════════════════════════════════════════════════════════════════
// COTE RÉELLEMENT JOUABLE PAR BOOKMAKER
//
// Les cotes envoyées à l'app doivent être EXACTEMENT celles que le joueur lit
// sur le site du bookmaker : c'est ce chiffre qui décide du profit garanti.
//
// 1xBet : son flux (GetGameZip) publie la cote BRUTE, alors que son site
// affiche et paie la cote nette de sa taxe sur les gains (10 % du gain net),
// arrondie vers le bas sur sa grille d'affichage.
//   flux 1.80  → site 1.72     (1 + 0.80 × 0.9 = 1.72)
//   flux 7.40  → site 6.75     (1 + 6.40 × 0.9 = 6.76 → 6.75)
//   flux 13.00 → site 11.50    (1 + 12.00 × 0.9 = 11.80 → 11.50)
//   flux 19.50 → site 17.50    (1 + 18.50 × 0.9 = 17.65 → 17.50)
// Les autres books publient déjà la cote de leur site : rien à convertir.
// ═══════════════════════════════════════════════════════════════════

/** Part du gain net réellement payée par 1xBet. */
export const XBET_NET_KEEP = 0.9;

/** Pas d'affichage des cotes chez 1xBet, par tranche de cote. */
function gridStep(odd) {
  if (odd < 2) return 0.02;
  if (odd < 5) return 0.05;
  if (odd < 10) return 0.25;
  return 0.5;
}

/** Cote du site 1xBet à partir de la cote brute du flux. */
export function xbetPlayableOdd(raw) {
  const c = Number(raw);
  if (!isFinite(c) || c <= 1) return c;
  const net = 1 + (c - 1) * XBET_NET_KEEP;
  const step = gridStep(net);
  // Arrondi vers le bas : on ne promet jamais plus que ce que le site affiche.
  const snapped = Math.floor(net / step + 1e-9) * step;
  return Math.round(snapped * 100) / 100;
}

const XBET = /1x\s*bet|onexbet/i;

/** Cote affichée par le bookmaker pour cette cote de flux. */
export function playableOdd(book, raw) {
  return XBET.test(String(book || '')) ? xbetPlayableOdd(raw) : Number(raw);
}
