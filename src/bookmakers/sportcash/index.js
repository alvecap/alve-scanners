import { listSportcash, scTakeOdds, scPalOf } from './list.js';
import { scEvento } from './api.js';
import { scFlatOdds } from './parse.js';

// SportCash (LONACI, Cote d'Ivoire) : bookmaker local, API publique anonyme,
// joignable en direct depuis les runners GitHub. Foot pre-match uniquement.
// Marches lus : 1X2, double chance, « les deux equipes marquent » — c'est tout
// ce que ce book publie (six marches par match, cf. parse.js).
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
    if (noCache) {
      const pal = scPalOf(match.id);
      if (pal) {
        try {
          return scFlatOdds(await scEvento(pal, match.id));
        } catch {
          /* repli sur la cote du listage */
        }
      }
    }
    return scTakeOdds(match.id);
  },
};
