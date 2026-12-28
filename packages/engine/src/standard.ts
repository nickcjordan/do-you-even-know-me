// Standard and Team Play. A seat is one player (Standard) or one team (Team Play); apart from
// who sits where, the two modes play the same. Rules are in the handoff's rules.md.
// Every function here works on a draft copy of the game and returns an error message or null.

import { guessSecondsOf } from './rules.js';
import { freshDecks } from './seen.js';
import type {
  CardId,
  Game,
  LensId,
  PlayerId,
  Role,
  Rules,
  Seat,
  SeatIndex,
  SeatScore,
  StandardPlay,
  StandardRound,
} from './types.js';
import { drawCards, drawLens, isPermutation, range, shuffle, type Random } from './util.js';

const JUDGE_ONLY = 'Only the Judge can do that.';
const JUDGE_NO_CARDS = "The Judge doesn't play cards this round.";
const JUDGE_NO_GUESS = "The Judge sits out the table's guess.";
const TEAMMATE_IS_JUDGE = "Your teammate is the Judge, so you're sitting out this round.";
const NOT_TIED = 'Only the tied players play cards in the tiebreak round.';
const NOT_SEATED = "You're not in this game.";
const CASUAL_NO_TOKENS = "Power tokens are left out when you're playing it casual.";
const TIEBREAK_NO_TOKENS = 'No power tokens in the tiebreak round.';
const NO_TIEBREAK_GUESS = "There's no table's guess in the tiebreak round.";
const GUESS_LOCKED = "The table's guess is already locked in.";
const NOT_GUESS_TIME = "It isn't time for the table's guess.";
const TIMES_UP = 'Time’s up. The row stays as it is.';

/**
 * How early a device may say the table's time is up, in ms. A device counts down in whole
 * seconds against the server's clock as it last heard it, so it can be a hair ahead.
 */
export const TIME_UP_GRACE_MS = 250;

/** The seat a player sits in, or null if they aren't seated. */
export function seatOf(play: StandardPlay, id: PlayerId | null): SeatIndex | null {
  if (id === null) return null;
  const seat = play.seats.findIndex((s) => s.members.includes(id));
  return seat < 0 ? null : seat;
}

/** What a person is doing this round. */
export function roleOf(play: StandardPlay, id: PlayerId | null): Role {
  const seat = seatOf(play, id);
  if (seat === null) return 'spectator';
  if (id === play.round.judgePlayer) return 'judge';
  return play.round.playingSeats.includes(seat) ? 'player' : 'sittingOut';
}

function newSeat(name: string, members: PlayerId[]): Seat {
  return { name, members, score: 0, hand: [], doubleDownUsed: false, mulliganUsed: false, judgeTurns: 0 };
}

function newRound(
  seats: Seat[],
  index: number,
  judgeSeat: SeatIndex,
  tiebreak: boolean,
  playingSeats: SeatIndex[],
  cardsEach: number,
): StandardRound {
  const seat = seats[judgeSeat] as Seat;
  return {
    index,
    tiebreak,
    judgeSeat,
    judgePlayer: seat.members[seat.judgeTurns % seat.members.length] as PlayerId,
    playingSeats,
    cardsEach,
    phase: 'flip',
    flip: null,
    lensOptions: [],
    lens: null,
    picks: {},
    mulligans: [],
    doubleDowns: [],
    row: null,
    judgeOrder: null,
    guess: null,
    guessMove: null,
    guessEndsAt: null,
    guessLocked: false,
    revealed: 0,
    scores: null,
  };
}

/** Every other seat, in turn order from the Judge's left. */
function seatsAfter(judgeSeat: SeatIndex, seatCount: number): SeatIndex[] {
  const out: SeatIndex[] = [];
  for (let step = 1; step < seatCount; step++) out.push((judgeSeat + step) % seatCount);
  return out;
}

function cardsEachFor(game: Game, play: StandardPlay): number {
  if (play.mode === 'team') return game.rules.team.cardsEach;
  return game.rules.standard[play.seats.length]?.cardsEach ?? 1;
}

/** Deal the hands and open the first round. The lobby has already been checked. */
export function startStandard(game: Game, mode: 'standard' | 'team', random: Random): string | null {
  const rules = game.rules;
  const first = game.lobby.firstJudge;
  if (first === null) return 'Pick who judges first.';

  let seats: Seat[];
  let cardsEach: number;
  let turnsEach: number;
  if (mode === 'standard') {
    const count = rules.standard[game.players.length];
    if (count === undefined) return 'Standard is for 3 to 7 players.';
    seats = game.players.map((player) => newSeat(player.name, [player.id]));
    cardsEach = count.cardsEach;
    turnsEach = count.turnsEach;
  } else {
    seats = game.lobby.teams.map((team, i) => {
      // The first Judge goes to the front of their team, so they judge on the team's first turn.
      const at = team.indexOf(first);
      const members = at > 0 ? [...team.slice(at), ...team.slice(0, at)] : team.slice();
      return newSeat(`Team ${i + 1}`, members);
    });
    cardsEach = rules.team.cardsEach;
    turnsEach = rules.team.turnsEach;
  }

  const firstSeat = seats.findIndex((seat) => seat.members.includes(first));
  if (firstSeat < 0) return 'Pick who judges first.';

  const judgeOrder: SeatIndex[] = [];
  for (let turn = 0; turn < turnsEach; turn++) {
    for (let step = 0; step < seats.length; step++) judgeOrder.push((firstSeat + step) % seats.length);
  }

  // Cards this room has already seen stay out of the draw piles until the rest run out (seen.ts).
  const decks = freshDecks(game.seen, random);
  const play: StandardPlay = {
    mode,
    seats,
    deck: decks.deck,
    discard: decks.discard,
    lensDeck: decks.lensDeck,
    lensDiscard: decks.lensDiscard,
    judgeOrder,
    round: newRound(seats, 0, firstSeat, false, seatsAfter(firstSeat, seats.length), cardsEach),
    history: [],
    winners: null,
  };
  for (const seat of seats) seat.hand = drawCards(play, rules.handSize, random);

  game.play = play;
  game.status = 'playing';
  // The piles carry it from here: what the room has seen is this game's discards.
  delete game.seen;
  return null;
}

/**
 * Points for one finished round. Each card scores its place in the Judge's row (lowest is 1),
 * plus the table bonus if the table had it in exactly the right spot. Double Down multiplies the
 * place of the seat's higher card only, never the bonus. Tiebreak places add no points.
 */
export function scoreStandardRound(round: StandardRound, rules: Rules): SeatScore[] {
  const order = round.judgeOrder ?? [];
  const guess = round.tiebreak ? null : round.guess;
  return round.playingSeats.map((seat) => {
    const cards = (round.picks[seat] ?? []).map((card) => {
      const at = order.indexOf(card);
      return { card, place: at + 1, tableRight: guess !== null && at >= 0 && guess[at] === card };
    });
    let points = 0;
    let doubledCard: CardId | null = null;
    if (!round.tiebreak) {
      for (const card of cards) points += card.place + (card.tableRight ? rules.tableBonus : 0);
      if (round.doubleDowns.includes(seat)) {
        let top = cards[0];
        for (const card of cards) if (top === undefined || card.place > top.place) top = card;
        if (top !== undefined) {
          doubledCard = top.card;
          points += (rules.doubleDownMultiplier - 1) * top.place;
        }
      }
    }
    return { seat, cards, doubledCard, points };
  });
}

function finishRound(play: StandardPlay, rules: Rules): void {
  const round = play.round;
  round.scores = scoreStandardRound(round, rules);
  for (const score of round.scores) {
    const seat = play.seats[score.seat];
    if (seat !== undefined) seat.score += score.points;
  }
  const judge = play.seats[round.judgeSeat];
  if (judge !== undefined) judge.judgeTurns += 1;
  round.phase = 'scored';
}

/** Reset: discard the played cards and both Lens cards, and everyone who played draws back up. */
function resetRound(play: StandardPlay, rules: Rules, random: Random): void {
  const round = play.round;
  for (const seat of round.playingSeats) play.discard.push(...(round.picks[seat] ?? []));
  play.lensDiscard.push(...round.lensOptions);
  for (const index of round.playingSeats) {
    const seat = play.seats[index];
    if (seat === undefined) continue;
    const short = rules.handSize - seat.hand.length;
    if (short > 0) seat.hand.push(...drawCards(play, short, random));
  }
  play.history.push(round);
}

/** The seat that must be one of the people playing cards this round, or why not. */
function playingSeat(play: StandardPlay, by: PlayerId, judgeMessage: string): { seat: SeatIndex } | { error: string } {
  const seat = seatOf(play, by);
  if (seat === null) return { error: NOT_SEATED };
  if (by === play.round.judgePlayer) return { error: judgeMessage };
  if (!play.round.playingSeats.includes(seat)) {
    return { error: seat === play.round.judgeSeat ? TEAMMATE_IS_JUDGE : NOT_TIED };
  }
  return { seat };
}

export function standardFlip(game: Game, play: StandardPlay, by: PlayerId, random: Random): string | null {
  const round = play.round;
  if (by !== round.judgePlayer) return JUDGE_ONLY;
  if (round.phase !== 'flip') return 'The heart token is already flipped for this round.';
  round.flip = random() < 0.5 ? 'love' : 'loathe';
  if (game.lobby.options.casual) {
    round.phase = 'pick';
  } else {
    round.lensOptions = drawLens(play, game.rules.lensChoices, random);
    round.phase = 'lens';
  }
  return null;
}

export function standardChooseLens(play: StandardPlay, by: PlayerId, lens: LensId): string | null {
  const round = play.round;
  if (by !== round.judgePlayer) return JUDGE_ONLY;
  if (round.phase !== 'lens') return "It isn't time to pick a Lens.";
  if (!round.lensOptions.includes(lens)) return 'Pick one of the Lens cards you drew.';
  round.lens = lens;
  round.phase = 'pick';
  return null;
}

export function standardMulligan(game: Game, play: StandardPlay, by: PlayerId, random: Random): string | null {
  const round = play.round;
  const found = playingSeat(play, by, JUDGE_NO_CARDS);
  if ('error' in found) return found.error;
  if (game.lobby.options.casual) return CASUAL_NO_TOKENS;
  if (round.tiebreak) return TIEBREAK_NO_TOKENS;
  const seat = play.seats[found.seat] as Seat;
  if (seat.mulliganUsed) return 'Your Mulligan is already used.';
  if (round.phase === 'flip' || round.phase === 'lens') return "You can play your Mulligan once it's time to pick.";
  if (round.phase !== 'pick' || round.picks[found.seat] !== undefined) {
    return 'You can only play your Mulligan before you pick.';
  }
  // Draw before discarding, so a deck that runs out can't hand back the cards just thrown away.
  const old = seat.hand;
  seat.hand = drawCards(play, game.rules.mulliganDraw, random);
  play.discard.push(...old);
  seat.mulliganUsed = true;
  round.mulligans.push(found.seat);
  return null;
}

export function standardPick(play: StandardPlay, by: PlayerId, cards: CardId[], random: Random): string | null {
  const round = play.round;
  const found = playingSeat(play, by, JUDGE_NO_CARDS);
  if ('error' in found) return found.error;
  if (round.phase !== 'pick') return "It isn't time to pick cards.";
  if (round.picks[found.seat] !== undefined) return 'Your cards are already in.';
  if (cards.length !== round.cardsEach) {
    return round.cardsEach === 1 ? 'Pick exactly 1 card.' : `Pick exactly ${round.cardsEach} cards.`;
  }
  if (new Set(cards).size !== cards.length) return 'Pick different cards.';
  const seat = play.seats[found.seat] as Seat;
  if (!cards.every((card) => seat.hand.includes(card))) return 'You can only play cards from your hand.';

  seat.hand = seat.hand.filter((card) => !cards.includes(card));
  round.picks[found.seat] = cards.slice();

  if (round.playingSeats.every((s) => round.picks[s] !== undefined)) {
    const played = round.playingSeats.flatMap((s) => round.picks[s] ?? []);
    round.row = shuffle(played, random);
    round.guess = round.tiebreak ? null : round.row.slice();
    round.phase = 'lock';
  }
  return null;
}

/** `now` is the command's time: the table's timer, if the game has one, starts from it. */
export function standardLock(game: Game, play: StandardPlay, by: PlayerId, order: CardId[], now: number): string | null {
  const round = play.round;
  if (by !== round.judgePlayer) return JUDGE_ONLY;
  if (round.phase !== 'lock' || round.row === null) {
    return round.judgeOrder !== null ? 'Your order is already locked in.' : "It isn't time to lock in your order.";
  }
  if (!isPermutation(order, round.row)) return 'Your order needs every card in the row, each one once.';
  round.judgeOrder = order.slice();
  // The tiebreak round skips the table's guess, so it has no timer either.
  if (round.tiebreak) {
    round.phase = 'reveal';
    return null;
  }
  // "Start the one-minute timer." The Judge saying "Locked" is what starts it.
  const seconds = guessSecondsOf(game);
  round.guessEndsAt = seconds > 0 ? now + seconds * 1000 : null;
  round.phase = 'guess';
  return null;
}

export function standardDoubleDown(game: Game, play: StandardPlay, by: PlayerId): string | null {
  const round = play.round;
  const found = playingSeat(play, by, JUDGE_NO_CARDS);
  if ('error' in found) return found.error;
  if (game.lobby.options.casual) return CASUAL_NO_TOKENS;
  if (round.tiebreak) return TIEBREAK_NO_TOKENS;
  const seat = play.seats[found.seat] as Seat;
  if (seat.doubleDownUsed) return 'Your Double Down is already used.';
  const open = (round.phase === 'lock' || round.phase === 'guess' || round.phase === 'reveal') && round.revealed === 0;
  if (!open) return 'You can play Double Down once the cards are face up, any time before the Reveal.';
  seat.doubleDownUsed = true;
  round.doubleDowns.push(found.seat);
  return null;
}

function guessGate(play: StandardPlay, by: PlayerId): string | null {
  const round = play.round;
  if (round.tiebreak) return NO_TIEBREAK_GUESS;
  const found = playingSeat(play, by, JUDGE_NO_GUESS);
  if ('error' in found) return found.error;
  if (round.phase !== 'guess' || round.row === null) return round.guessLocked ? GUESS_LOCKED : NOT_GUESS_TIME;
  return null;
}

/**
 * Which card a change of order moved. Moving one card leaves every other card in the same
 * order, so it is the card that can be taken out of both rows to make them match. Swapping two
 * neighbors fits either card, and a device that sent several moves as one fits none, so the
 * sender's own word (`hint`) settles those when it names a card that did change place.
 */
export function movedCard(before: readonly CardId[], after: readonly CardId[], hint?: CardId): CardId | null {
  const changed = after.filter((card, index) => before[index] !== card);
  if (changed.length === 0) return null;
  const without = (row: readonly CardId[], card: CardId) => row.filter((c) => c !== card);
  const same = (a: CardId[], b: CardId[]) => a.every((card, index) => b[index] === card);
  const single = changed.filter((card) => same(without(before, card), without(after, card)));
  const candidates = single.length > 0 ? single : changed;
  if (hint !== undefined && candidates.includes(hint)) return hint;
  // Otherwise the card that travelled farthest.
  const distance = (card: CardId) => Math.abs(before.indexOf(card) - after.indexOf(card));
  return candidates.reduce((best, card) => (distance(card) > distance(best) ? card : best), candidates[0] as CardId);
}

export function standardSetGuess(
  play: StandardPlay,
  by: PlayerId,
  order: CardId[],
  moved: CardId | undefined,
  now: number,
): string | null {
  const error = guessGate(play, by);
  if (error !== null) return error;
  const round = play.round;
  // "When time's up, the row stays as it is." Locking it (`submitGuess`, `timeUp`) still works.
  if (round.guessEndsAt != null && now >= round.guessEndsAt) return TIMES_UP;
  const row = round.row ?? [];
  if (!isPermutation(order, row)) return "The table's guess needs every card in the row, each one once.";
  const card = movedCard(round.guess ?? row, order, moved);
  if (card !== null) round.guessMove = { by, card };
  round.guess = order.slice();
  return null;
}

/** The table's guess stands as it lies, and the round moves on to the Reveal. */
function lockGuess(round: StandardRound): void {
  if (round.guess === null) round.guess = (round.row ?? []).slice();
  round.guessLocked = true;
  round.phase = 'reveal';
}

export function standardSubmitGuess(play: StandardPlay, by: PlayerId): string | null {
  const error = guessGate(play, by);
  if (error !== null) return error;
  lockGuess(play.round);
  return null;
}

/**
 * The table's timer has run out: lock the guess as it lies, exactly as `submitGuess` does.
 *
 * Nothing on the server wakes up when the time comes (a Lambda only runs when a message
 * arrives), so every phone in the game sends this when its own countdown reaches zero. The
 * first one in closes the guess, and the rest are refused, which nobody is shown. Whether the
 * time is really up is checked here, against the command's time: a phone's word is never
 * taken for it. Anyone in the game may send it, the Judge and their sitting-out teammates
 * too, so the round moves on even when every guesser's phone is asleep.
 */
export function standardTimeUp(play: StandardPlay, now: number): string | null {
  const round = play.round;
  if (round.tiebreak) return NO_TIEBREAK_GUESS;
  if (round.phase !== 'guess' || round.row === null) return round.guessLocked ? GUESS_LOCKED : NOT_GUESS_TIME;
  if (round.guessEndsAt == null) return 'This game has no timer on the table’s guess.';
  if (now < round.guessEndsAt - TIME_UP_GRACE_MS) return 'The table still has time.';
  lockGuess(round);
  return null;
}

export function standardReveal(game: Game, play: StandardPlay, by: PlayerId, all: boolean): string | null {
  const round = play.round;
  if (by !== round.judgePlayer) return JUDGE_ONLY;
  if (round.phase !== 'reveal' || round.row === null) return "It isn't time for the Reveal.";
  round.revealed = all ? round.row.length : Math.min(round.row.length, round.revealed + 1);
  if (round.revealed >= round.row.length) finishRound(play, game.rules);
  return null;
}

/** The seat whose card the Judge ranked highest. */
function highestCardSeat(round: StandardRound): SeatIndex | null {
  const top = round.judgeOrder?.[round.judgeOrder.length - 1];
  if (top === undefined) return null;
  for (const seat of round.playingSeats) if ((round.picks[seat] ?? []).includes(top)) return seat;
  return null;
}

export function standardNextRound(game: Game, play: StandardPlay, by: PlayerId, random: Random): string | null {
  const round = play.round;
  if (by !== round.judgePlayer && by !== game.hostId) return 'Only the Judge or the host can start the next round.';
  if (round.phase !== 'scored') return "This round isn't finished yet.";

  const finish = (winners: SeatIndex[]): null => {
    play.winners = winners;
    game.status = 'finished';
    return null;
  };

  // The tiebreak round settles it: the highest card wins.
  if (round.tiebreak) {
    const winner = highestCardSeat(round);
    return finish(winner === null ? round.playingSeats.slice() : [winner]);
  }

  const seatCount = play.seats.length;
  const next = round.index + 1;
  if (next < play.judgeOrder.length) {
    const judgeSeat = play.judgeOrder[next] as SeatIndex;
    resetRound(play, game.rules, random);
    play.round = newRound(play.seats, next, judgeSeat, false, seatsAfter(judgeSeat, seatCount), cardsEachFor(game, play));
    return null;
  }

  // Everyone has had their turns. Highest total wins.
  const best = Math.max(...play.seats.map((seat) => seat.score));
  const tied = range(seatCount).filter((seat) => play.seats[seat]?.score === best);
  // One clear winner, or every seat tied (they share the win).
  if (tied.length === 1 || tied.length === seatCount) return finish(tied);

  // Tiebreak round: the next seat in turn order that isn't tied judges, and each tied seat plays one card.
  // (If everyone but the last Judge is tied, turn order comes back around to that Judge.)
  const judgeSeat = [...seatsAfter(round.judgeSeat, seatCount), round.judgeSeat].find((seat) => !tied.includes(seat));
  if (judgeSeat === undefined) return finish(tied);
  resetRound(play, game.rules, random);
  const playing = seatsAfter(judgeSeat, seatCount).filter((seat) => tied.includes(seat));
  play.round = newRound(play.seats, next, judgeSeat, true, playing, 1);
  return null;
}
