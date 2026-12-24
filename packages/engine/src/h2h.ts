// Head to Head: two players, Judge and Guesser, swapping every round. Every round is a Love It
// round, and there are no power tokens. Rules are in the handoff's rules.md.
// Every function here works on a draft copy of the game and returns an error message or null.

import { bandIndexFor } from './rules.js';
import { freshDecks } from './seen.js';
import type { CardId, Game, H2HPlay, H2HRound, LensId, PlayerId, Rules } from './types.js';
import { drawCards, drawLens, isPermutation, range, rightSpots, shuffle, type Decks, type Random } from './util.js';

const JUDGE_ONLY = 'Only the Judge can do that.';
const GUESSER_ONLY = 'Only the Guesser can do that.';

function newRound(
  decks: Decks,
  players: [PlayerId, PlayerId],
  index: number,
  extra: boolean,
  rules: Rules,
  random: Random,
): H2HRound {
  return {
    index,
    extra,
    judge: players[index % 2 === 0 ? 0 : 1],
    guesser: players[index % 2 === 0 ? 1 : 0],
    phase: 'lens',
    lensOptions: drawLens(decks, rules.lensChoices, random),
    lens: null,
    cards: [],
    judgeOrder: null,
    guess: [],
    firstGuess: null,
    firstCount: null,
    secondCount: null,
    perfect: false,
    points: null,
  };
}

/** Shuffle the decks and open the first round. The lobby has already been checked. */
export function startH2H(game: Game, random: Random): string | null {
  const [a, b] = game.players;
  if (a === undefined || b === undefined || game.players.length !== 2) return 'Head to Head is for 2 players.';
  const first = game.lobby.firstJudge;
  if (first !== a.id && first !== b.id) return 'Pick who judges first.';
  const players: [PlayerId, PlayerId] = first === b.id ? [b.id, a.id] : [a.id, b.id];

  // Cards this room has already seen stay out of the draw piles until the rest run out (seen.ts).
  const decks = freshDecks(game.seen, random);
  const round = newRound(decks, players, 0, false, game.rules, random);
  const play: H2HPlay = {
    mode: 'h2h',
    scoring: game.lobby.options.h2hScoring,
    players,
    scores: [0, 0],
    deck: decks.deck,
    discard: decks.discard,
    lensDeck: decks.lensDeck,
    lensDiscard: decks.lensDiscard,
    round,
    history: [],
    result: null,
  };
  game.play = play;
  game.status = 'playing';
  // The piles carry it from here: what the room has seen is this game's discards.
  delete game.seen;
  return null;
}

export function h2hChooseLens(game: Game, play: H2HPlay, by: PlayerId, lens: LensId, random: Random): string | null {
  const round = play.round;
  if (by !== round.judge) return JUDGE_ONLY;
  if (round.phase !== 'lens') return "It isn't time to pick a Lens.";
  if (!round.lensOptions.includes(lens)) return 'Pick one of the Lens cards you drew.';
  round.lens = lens;
  // Deal: the cards go face up between the two players.
  round.cards = drawCards(play, game.rules.h2h.cards, random);
  round.guess = round.cards.slice();
  round.phase = 'lock';
  return null;
}

export function h2hLock(play: H2HPlay, by: PlayerId, order: CardId[]): string | null {
  const round = play.round;
  if (by !== round.judge) return JUDGE_ONLY;
  if (round.phase !== 'lock') {
    return round.judgeOrder !== null ? 'Your order is already locked in.' : "It isn't time to lock in your order.";
  }
  if (!isPermutation(order, round.cards)) return 'Your order needs every card in the row, each one once.';
  round.judgeOrder = order.slice();
  round.phase = 'guess';
  return null;
}

export function h2hSetGuess(play: H2HPlay, by: PlayerId, order: CardId[]): string | null {
  const round = play.round;
  if (by !== round.guesser) return GUESSER_ONLY;
  if (round.phase !== 'guess' && round.phase !== 'second') return "It isn't time to guess.";
  if (!isPermutation(order, round.cards)) return 'Your guess needs every card in the row, each one once.';
  round.guess = order.slice();
  return null;
}

export function h2hSubmitGuess(play: H2HPlay, by: PlayerId): string | null {
  const round = play.round;
  if (by !== round.guesser) return GUESSER_ONLY;
  const order = round.judgeOrder;
  if ((round.phase !== 'guess' && round.phase !== 'second') || order === null) return "It isn't time to guess.";

  if (round.phase === 'guess') {
    // Count: how many are in the right spot, but not which ones.
    round.firstGuess = round.guess.slice();
    round.firstCount = rightSpots(round.guess, order);
    if (round.firstCount === round.cards.length) {
      // All right on the first guess: no second guess needed.
      round.perfect = true;
      round.secondCount = round.firstCount;
      round.phase = 'reveal';
    } else {
      round.phase = 'second';
    }
    return null;
  }

  round.secondCount = rightSpots(round.guess, order);
  round.phase = 'reveal';
  return null;
}

export function h2hReveal(game: Game, play: H2HPlay, by: PlayerId): string | null {
  const round = play.round;
  if (by !== round.judge) return JUDGE_ONLY;
  if (round.phase !== 'reveal') return "It isn't time for the Reveal.";
  const rules = game.rules.h2h;
  round.points = round.perfect ? rules.perfectFirstGuess : (round.secondCount ?? 0) * rules.pointsPerRight;
  const guesser = play.players[0] === round.guesser ? 0 : 1;
  play.scores[guesser] += round.points;
  round.phase = 'scored';
  return null;
}

export function h2hNextRound(game: Game, play: H2HPlay, by: PlayerId, random: Random): string | null {
  const round = play.round;
  if (by !== round.judge && by !== game.hostId) return 'Only the Judge or the host can start the next round.';
  if (round.phase !== 'scored') return "This round isn't finished yet.";

  const rules = game.rules.h2h;
  const [first, second] = play.scores;
  const played = round.index + 1;

  const another = (extra: boolean): null => {
    play.discard.push(...round.cards);
    play.lensDiscard.push(...round.lensOptions);
    play.history.push(round);
    play.round = newRound(play, play.players, played, extra, game.rules, random);
    return null;
  };
  const finish = (result: H2HPlay['result']): null => {
    play.result = result;
    game.status = 'finished';
    return null;
  };

  if (played < rules.rounds) return another(false);

  if (play.scoring === 'together') {
    const total = first + second;
    const bandIndex = bandIndexFor(total, game.rules);
    return finish({ scoring: 'together', total, verdict: rules.bands[bandIndex]?.name ?? '', bandIndex });
  }

  // Versus. Tied? Play one more round each, so both guess once more.
  const extraPlayed = played - rules.rounds;
  if (extraPlayed % 2 === 1) return another(true);
  if (first !== second) return finish({ scoring: 'versus', winners: [first > second ? play.players[0] : play.players[1]] });
  if (extraPlayed / 2 >= rules.maxExtraPairs) return finish({ scoring: 'versus', winners: [play.players[0], play.players[1]] });
  return another(true);
}
