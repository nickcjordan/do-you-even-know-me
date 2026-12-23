// What the TV page says, worked out from a view. Nothing here draws anything or decides
// anything about the game: it reads the spectator's view and puts words and order to it, so
// it can be tested without a screen.

import type {
  CardId,
  GameView,
  H2HPlayView,
  PlayView,
  PlayerId,
  SeatIndex,
  StandardPlayView,
  StandardRoundView,
} from '@dykm/engine';
import { hostName, listNames, playerName } from '../game/helpers';
import { pickWaitingLine, waitingOn } from '../game/presence';
import type { Awaited } from '../game/presence';

// ---------------------------------------------------------------------------
// The round
// ---------------------------------------------------------------------------

/** "Round 3 of 8", "Tiebreak round", "Extra round". */
export function roundLabel(play: PlayView): string {
  const round = play.round;
  if (play.mode === 'h2h') return play.round.extra ? 'Extra round' : `Round ${round.index + 1} of ${play.totalRounds}`;
  return play.round.tiebreak ? 'Tiebreak round' : `Round ${round.index + 1} of ${play.totalRounds}`;
}

/** Whoever can move a scored round on: the Judge, or the host when that is someone else. */
function judgeOrHost(view: GameView, judge: PlayerId): string {
  const name = playerName(view, judge);
  return view.hostId === null || view.hostId === judge ? name : `${name} or ${hostName(view)}`;
}

/**
 * The line across the bottom of the TV: what the game is waiting for right now. null when it
 * isn't waiting on anyone (the game is over).
 */
export function waitingLine(view: GameView): string | null {
  if (view.status === 'lobby') {
    if (view.players.length === 0) return 'Waiting for the first player to join.';
    return `Waiting for ${hostName(view)} to start the game.`;
  }
  const play = view.play;
  if (view.status !== 'playing' || play === null) return null;

  if (play.mode === 'h2h') {
    const round = play.round;
    const judge = playerName(view, round.judge);
    const guesser = playerName(view, round.guesser);
    switch (round.phase) {
      case 'lens':
        return `Waiting for ${judge} to pick a Lens.`;
      case 'lock':
        return `${judge} is deciding their order. Nobody talks about the cards until ${judge} locks in.`;
      case 'guess':
        return `${guesser} is putting the cards in the order they think ${judge} chose.`;
      case 'second':
        return `Waiting for ${guesser} to lock in a second guess.`;
      case 'reveal':
        return `Waiting for ${judge} to show their real order.`;
      case 'scored':
        return `Waiting for ${judgeOrHost(view, round.judge)} to keep things moving.`;
    }
  }

  const round = play.round;
  const judge = playerName(view, round.judgePlayer);
  switch (round.phase) {
    case 'flip':
      return `Waiting for ${judge} to flip the heart token.`;
    case 'lens':
      return `Waiting for ${judge} to pick a Lens.`;
    case 'pick':
      return pickWaitingLine(play);
    case 'lock':
      return `${judge} is deciding their order. Nobody talks about the cards until ${judge} locks in.`;
    case 'guess':
      return `The table is putting the cards in the order they think ${judge} chose.`;
    case 'reveal':
      return `${judge} is showing their real order.`;
    case 'scored':
      return `Waiting for ${judgeOrHost(view, round.judgePlayer)} to keep things moving.`;
  }
}

/** More names than this in the bottom line is a crowd, not a list. */
export const MOST_NAMES_SHOWN = 6;

/**
 * The names shown beside the waiting line, each marked here or away: everyone the game is
 * waiting on. When that is a crowd (a big table guessing), only the ones who are away, because
 * those are the ones the room needs to hear about.
 */
export function waitingNames(view: GameView): Awaited[] {
  const all = waitingOn(view);
  return all.length <= MOST_NAMES_SHOWN ? all : all.filter((player) => player.away);
}

// ---------------------------------------------------------------------------
// The row of cards
// ---------------------------------------------------------------------------

/**
 * How the row is laid out on a wide screen: one column for a short row, two for a long one, so
 * the cards stay big. The second column carries on from the bottom of the first.
 */
export function rowShape(count: number): { columns: 1 | 2; rows: number } {
  const columns = count > 3 ? 2 : 1;
  return { columns, rows: Math.max(1, Math.ceil(count / columns)) };
}

/** The most people the lobby lists in one column before it goes to two. */
export const LOBBY_COLUMN = 12;

/**
 * How the lobby lists the people who have joined: one line each, in one column, or in two
 * once there are too many for that. The page sizes the lines to fit the rows.
 */
export function lobbyShape(count: number): { columns: 1 | 2; rows: number } {
  const columns = count > LOBBY_COLUMN ? 2 : 1;
  return { columns, rows: Math.max(1, Math.ceil(count / columns)) };
}

/** How the table did on one card of the Judge's order. */
export interface TableMark {
  /** The table had this card in exactly this place. */
  right: boolean;
  /** Where the table had it, counting from 1. null if the card isn't in the guess. */
  guessedPlace: number | null;
}

/** null when there was no guess to compare with (a tiebreak round). */
export function tableMark(guess: readonly CardId[] | null, card: CardId, index: number): TableMark | null {
  if (!guess) return null;
  const at = guess.indexOf(card);
  return { right: at === index, guessedPlace: at >= 0 ? at + 1 : null };
}

/** One place in the Judge's order during the Reveal. */
export interface RevealSlot {
  /** The Judge's card for this place, or null while it hasn't been shown. */
  card: CardId | null;
  /** How the table did on it, once it is shown. */
  mark: TableMark | null;
  /** While it isn't shown: the card the table put in this place. */
  tableGuess: CardId | null;
}

/**
 * The Reveal as it stands, lowest place first: the Judge's cards shown so far, and for the
 * places still hidden, what the table guessed there.
 */
export function revealSlots(round: StandardRoundView): RevealSlot[] {
  const shown = round.revealedOrder ?? (round.row ?? []).map(() => null);
  return shown.map((card, index) => ({
    card,
    mark: card === null ? null : tableMark(round.guess, card, index),
    tableGuess: card === null ? (round.guess?.[index] ?? null) : null,
  }));
}

// ---------------------------------------------------------------------------
// Scores
// ---------------------------------------------------------------------------

/** What a seat gained in a scored round. null if it didn't play (the Judge, or sitting out) or the round isn't scored. */
export function roundGain(round: StandardRoundView, seat: SeatIndex): number | null {
  if (round.phase !== 'scored' || round.tiebreak) return null;
  return round.scores?.find((score) => score.seat === seat)?.points ?? null;
}

/** One card of a scored round's order: who played it, and how it did. */
export interface ScoredCard {
  card: CardId;
  /** The seat that played it. null if the view doesn't say. */
  owner: SeatIndex | null;
  /** The table had it in exactly this place. */
  tableRight: boolean;
  /** Its seat played a Double Down on it. */
  doubled: boolean;
  /** The highest card of a tiebreak round: the one that wins it. */
  top: boolean;
}

/** The Judge's order for a scored round, lowest first, with what the TV says under each card. */
export function scoredCards(round: StandardRoundView): ScoredCard[] {
  const order = round.judgeOrder ?? (round.revealedOrder ?? []).filter((card): card is CardId => card !== null);
  const scores = round.scores ?? [];
  return order.map((card, index) => {
    const owner = round.owners[card];
    const score = owner === undefined ? undefined : scores.find((entry) => entry.seat === owner);
    return {
      card,
      owner: owner ?? null,
      tableRight: score?.cards.find((entry) => entry.card === card)?.tableRight ?? false,
      doubled: score?.doubledCard === card,
      top: round.tiebreak && index === order.length - 1,
    };
  });
}

export interface Standing {
  index: SeatIndex;
  name: string;
  score: number;
  won: boolean;
}

/** The seats from the highest total down. Ties keep their table order. */
export function standings(play: StandardPlayView): Standing[] {
  const winners = play.winners ?? [];
  return play.seats
    .map((seat, index) => ({ index, name: seat.name, score: seat.score, won: winners.includes(index) }))
    .sort((a, b) => b.score - a.score);
}

/**
 * The headline when a game ends: "Ben wins!", "Ana and Ben share the win", or "Everyone
 * shares the win" when all `of` of them do.
 */
export function winnerTitle(names: string[], of: number): string {
  if (names.length === 0) return 'That’s the game';
  if (names.length === 1) return `${names[0]} wins!`;
  if (names.length >= of) return 'Everyone shares the win';
  return `${listNames(names)} share the win`;
}

export function standardWinnerTitle(play: StandardPlayView): string {
  const winners = play.winners ?? [];
  return winnerTitle(
    winners.map((seat) => play.seats[seat]?.name ?? 'Someone'),
    play.seats.length,
  );
}

/** Versus only. In a tied Versus game both players share the win. */
export function h2hWinnerTitle(view: GameView, play: H2HPlayView): string {
  const winners = play.result?.scoring === 'versus' ? play.result.winners : [];
  return winnerTitle(
    winners.map((id) => playerName(view, id)),
    play.players.length,
  );
}

// ---------------------------------------------------------------------------
// Links
// ---------------------------------------------------------------------------

/** The TV page's path for a game. */
export function tvPath(code: string): string {
  return `/game/${code}/tv`;
}

/**
 * The TV page's link, made from the game's invite link, so it carries the site's password
 * after the # exactly when an invite link does.
 */
export function tvLinkFrom(inviteLink: string): string {
  const hashAt = inviteLink.indexOf('#');
  const link = hashAt < 0 ? inviteLink : inviteLink.slice(0, hashAt);
  const hash = hashAt < 0 ? '' : inviteLink.slice(hashAt);
  return `${link.replace(/\/+$/, '')}/tv${hash}`;
}
