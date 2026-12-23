// Reading a game back once rounds are scored: which rounds are done, and the moments worth
// pointing at when it's over. Nothing here decides anything about the game. It only looks at
// what the server already sent (a view holds every finished round) and picks things out.

import type {
  CardId,
  H2HPlayView,
  H2HRoundView,
  PlayerId,
  Rules,
  SeatIndex,
  SeatScore,
  StandardPlayView,
  StandardRoundView,
} from '@dykm/engine';

/**
 * Every round whose points are in, oldest first. `history` holds the rounds before the one in
 * play; that one joins them once it is scored (a finished game keeps its last round there).
 */
export function scoredRounds(play: StandardPlayView): StandardRoundView[] {
  return play.round.phase === 'scored' ? [...play.history, play.round] : play.history;
}

export function h2hScoredRounds(play: H2HPlayView): H2HRoundView[] {
  return play.round.phase === 'scored' ? [...play.history, play.round] : play.history;
}

/** How many cards the table put in the Judge's exact spot. null when the round had no guess. */
export function tableRead(round: StandardRoundView): { right: number; of: number } | null {
  const order = round.judgeOrder;
  const guess = round.guess;
  if (round.tiebreak || !order || !guess || order.length === 0) return null;
  return { right: order.filter((card, index) => guess[index] === card).length, of: order.length };
}

export interface Highlights {
  /** The most points one seat took in one round. */
  bigRound: { round: StandardRoundView; score: SeatScore } | null;
  /** The round where the table had the most cards exactly right. */
  bestRead: { round: StandardRoundView; right: number; of: number } | null;
  /** The card the table had farthest from where the Judge put it. Places count from 1. */
  surprise: { round: StandardRoundView; card: CardId; guessed: number; actual: number; of: number } | null;
  /** The Double Down that added the most. */
  doubleDown: { round: StandardRoundView; seat: SeatIndex; card: CardId; gained: number } | null;
  /** The Judge the table read best over all their rounds, and the one it read worst. */
  bestKnown: { player: PlayerId; right: number; of: number } | null;
  hardest: { player: PlayerId; right: number; of: number } | null;
}

/**
 * The moments of a Standard or Team Play game. Tiebreak rounds are left out: they have no
 * guess and add no points. A tie between two moments goes to the earlier round.
 */
export function standardHighlights(rounds: StandardRoundView[], rules: Rules): Highlights {
  const out: Highlights = { bigRound: null, bestRead: null, surprise: null, doubleDown: null, bestKnown: null, hardest: null };
  const judges = new Map<PlayerId, { right: number; of: number }>();

  for (const round of rounds) {
    if (round.tiebreak || round.phase !== 'scored') continue;

    for (const score of round.scores ?? []) {
      if (score.points > (out.bigRound?.score.points ?? 0)) out.bigRound = { round, score };
      if (score.doubledCard !== null) {
        const place = score.cards.find((c) => c.card === score.doubledCard)?.place ?? 0;
        const gained = (rules.doubleDownMultiplier - 1) * place;
        if (gained > (out.doubleDown?.gained ?? 0)) {
          out.doubleDown = { round, seat: score.seat, card: score.doubledCard, gained };
        }
      }
    }

    const read = tableRead(round);
    if (read === null) continue;
    if (read.right > (out.bestRead?.right ?? 0)) out.bestRead = { round, ...read };
    const tally = judges.get(round.judgePlayer) ?? { right: 0, of: 0 };
    judges.set(round.judgePlayer, { right: tally.right + read.right, of: tally.of + read.of });

    (round.judgeOrder ?? []).forEach((card, index) => {
      const guessed = (round.guess ?? []).indexOf(card);
      if (guessed < 0) return;
      const far = Math.abs(guessed - index);
      const farthest = out.surprise ? Math.abs(out.surprise.guessed - out.surprise.actual) : 1;
      // Off by one is an ordinary miss, so a surprise is two places or more.
      if (far > farthest) out.surprise = { round, card, guessed: guessed + 1, actual: index + 1, of: read.of };
    });
  }

  // "Knew best" only means something when the table read one Judge better than another.
  const rate = (t: { right: number; of: number }) => (t.of === 0 ? 0 : t.right / t.of);
  let best: [PlayerId, { right: number; of: number }] | null = null;
  let worst: [PlayerId, { right: number; of: number }] | null = null;
  for (const entry of judges) {
    if (best === null || rate(entry[1]) > rate(best[1])) best = entry;
    if (worst === null || rate(entry[1]) < rate(worst[1])) worst = entry;
  }
  if (best !== null && worst !== null && rate(best[1]) > rate(worst[1])) {
    out.bestKnown = { player: best[0], ...best[1] };
    out.hardest = { player: worst[0], ...worst[1] };
  }
  return out;
}
