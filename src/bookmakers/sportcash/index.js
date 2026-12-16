import { listSportcash, scTakeOdds, scPalOf } from './list.js';
import { scEvento } from './api.js';
import { scFlatOdds } from './parse.js';

// SportCash (LONACI, Cote d'Ivoire) : bookmaker local, API publique anonyme,
// joignable en direct depuis les runners GitHub. Foot pre-match uniquement.
// Marches lus : 1X2, double chance, « les deux equipes marquent » — c'est tout
// ce que ce book publie (six marches par match, cf. parse.js).

// reserveTicket (code coupon) reclame le palinsesto (pal) et le libelle du
// match en plus des identifiants de selection : on les joint a chaque entree de
// _ids, que le coupon transmis a l'app reprend telle quelle. Verifie le
// 16/12/2026 : le code relu sur le site redonne exactement la selection.
function stamp(odds, pal, match) {
  const ids = odds && odds._ids;
  if (!ids) return odds;
  const name = match && match.home && match.away ? `${match.home} - ${match.away}` : '';
  for (const k of Object.keys(ids)) {
    if (pal) ids[k].pal = String(pal);
    if (name) ids[k].event_name = name;
  }
  return odds;
}

export default {
  key: 'sportcash',
  label: 'SportCash',
  supports: { prematch: true, live: false },
  async listMatches({ sport = 'football', live = false, horizonHours = 72 } = {}) {
    return listSportcash({ sport, live, horizonHours });
  },
  async getOdds(match, { sport = 'football', live = false, noCache = false } = {}) {
    if (sport !== 'football' || live) return {};
    // CONFIRMATION (noCache) : le listage de la competition a pu servir un prix
    // perime. On relit alors l'evenement seul chez le book ; c'est cette lecture
    // qui fait foi. Si elle echoue, on garde la cote du listage plutot que de
    // perdre l'opportunite.
    const pal = scPalOf(match.id);
    if (noCache && pal) {
      try {
        return stamp(scFlatOdds(await scEvento(pal, match.id)), pal, match);
      } catch {
        /* repli sur la cote du listage */
      }
    }
    return stamp(scTakeOdds(match.id), pal, match);
  },
};
