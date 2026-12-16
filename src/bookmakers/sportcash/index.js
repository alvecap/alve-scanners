import { listSportcash, scTakeOdds } from './list.js';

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
  async getOdds(match, { sport = 'football', live = false } = {}) {
    if (sport !== 'football' || live) return {};
    return scTakeOdds(match.id);
  },
};
