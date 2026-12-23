// What a bot does when the game is waiting on it. Bots only fill seats, so one or two people
// can play: they follow the rules exactly as a person would and send the same commands.
//
// The brain is `botMoveFromView`, and a view is all it is given. `botMove` builds the bot's own
// view with `viewFor` and hands over nothing else, so a bot can never know more than a person
// sitting in its seat: not another hand, not who played a card, not the Judge's order.
//
// A bot has a steady taste: a score for every card, worked out from the bot's id and the card,
// the same every time. It ranks and picks by that score, so its orders agree with each other
// from round to round and the table has something to learn about it.
//
// What a bot never does: play a Mulligan or a Double Down, tap "Next round" (the host is always
// a person, and may), or touch anything a person shares with it. With a person among the
// guessers it leaves the table's guess alone, and with a person on its team it leaves the
// team's pick to them.

import { isBotPlayer } from './bot-seat.js';
import { actingNow } from './turn.js';
import type {
  CardId,
  Command,
  Flip,
  Game,
  GameView,
  H2HPlayView,
  LensId,
  PlayerId,
  StandardPlayView,
} from './types.js';
import type { Random } from './util.js';
import { viewFor } from './view.js';

/** The commands a bot ever sends. */
export type BotCommand = Extract<
  Command,
  { type: 'flip' | 'chooseLens' | 'pick' | 'lock' | 'setGuess' | 'submitGuess' | 'reveal' }
>;

export interface BotMove {
  by: PlayerId;
  command: BotCommand;
}

const NOBODY: ReadonlySet<PlayerId> = new Set();

// ---------------------------------------------------------------------------
// Taste
// ---------------------------------------------------------------------------

/**
 * How much this bot likes a card, from 0 up to (not including) 1. The same answer every time:
 * it is a hash of the bot's id and the card, with no dice in it.
 */
export function botTaste(botId: PlayerId, card: CardId): number {
  const text = `${botId}#${card}`;
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  // A last stir, so cards that sit side by side in the deck land far apart.
  h ^= h >>> 16;
  h = Math.imul(h, 0x85ebca6b);
  h ^= h >>> 13;
  h = Math.imul(h, 0xc2b2ae35);
  h ^= h >>> 16;
  return (h >>> 0) / 4294967296;
}

/**
 * These cards in the bot's own order, lowest to highest. "Highest" is loved most in a Love It
 * round and loathed most in a Loathe It round, so Loathe It turns the order around.
 */
export function botOrder(botId: PlayerId, cards: readonly CardId[], flip: Flip): CardId[] {
  const leastLikedFirst = cards.slice().sort((a, b) => botTaste(botId, a) - botTaste(botId, b) || a - b);
  return flip === 'loathe' ? leastLikedFirst.reverse() : leastLikedFirst;
}

// ---------------------------------------------------------------------------
// The brain: one view in, one command out
// ---------------------------------------------------------------------------

function sameOrder(a: readonly CardId[], b: readonly CardId[]): boolean {
  return a.length === b.length && a.every((card, i) => b[i] === card);
}

function pickOne<T>(items: readonly T[], random: Random): T | undefined {
  return items[Math.min(items.length - 1, Math.max(0, Math.floor(random() * items.length)))];
}

function chooseLens(options: readonly LensId[], random: Random): BotCommand | null {
  const lens = pickOne(options, random);
  return lens === undefined ? null : { type: 'chooseLens', lens };
}

/** Put the row in `order`, then lock it: one command each time the bot is asked. */
function arrangeThenLock(current: readonly CardId[], order: CardId[]): BotCommand {
  return sameOrder(current, order) ? { type: 'submitGuess' } : { type: 'setGuess', order };
}

/**
 * The same cards with every one in a new spot: neighbors trade places, and with an odd count
 * the last three turn one step. For a second guess after a count of none right, where any card
 * left where it was is certainly wrong.
 */
function everyCardMoved(order: readonly CardId[]): CardId[] {
  const out = order.slice();
  const n = out.length;
  if (n < 2) return out;
  const paired = n % 2 === 0 ? n : n - 3;
  for (let i = 0; i + 1 < paired; i += 2) {
    out[i] = order[i + 1] as CardId;
    out[i + 1] = order[i] as CardId;
  }
  if (n % 2 === 1) {
    out[n - 3] = order[n - 2] as CardId;
    out[n - 2] = order[n - 1] as CardId;
    out[n - 1] = order[n - 3] as CardId;
  }
  return out;
}

function standardMove(view: GameView, play: StandardPlayView, me: PlayerId, random: Random): BotCommand | null {
  const round = play.round;
  const flip: Flip = round.flip ?? 'love';
  const isPerson = (id: PlayerId): boolean => view.players.find((player) => player.id === id)?.bot !== true;

  switch (round.phase) {
    // In these four the game waits on the Judge alone, so the bot is the Judge.
    case 'flip':
      return { type: 'flip' };
    case 'lens':
      return chooseLens(round.lensOptions, random);
    case 'lock':
      return round.row === null ? null : { type: 'lock', order: botOrder(me, round.row, flip) };
    case 'reveal':
      return { type: 'reveal', all: true };

    case 'pick': {
      const seat = play.you.seat === null ? undefined : play.seats[play.you.seat];
      if (seat === undefined || play.you.picks !== null) return null;
      // A team's cards are the team's to agree on. With a person on the team the bot leaves the
      // pick to them, and on a team of bots the first one picks.
      if (seat.members.some(isPerson) || seat.members[0] !== me) return null;
      if (play.you.hand.length < round.cardsEach) return null;
      // The cards it would put highest: loved most, or loathed most in a Loathe It round.
      const order = botOrder(me, play.you.hand, flip);
      return { type: 'pick', cards: order.slice(order.length - round.cardsEach) };
    }

    case 'guess': {
      const guessers = round.playingSeats.flatMap((seat) => play.seats[seat]?.members ?? []);
      // One shared guess. With a person among the guessers it is theirs to arrange and lock.
      // With only bots, the first of them puts the row in its own order and locks it.
      if (round.row === null || guessers.some(isPerson) || guessers[0] !== me) return null;
      return arrangeThenLock(round.guess ?? round.row, botOrder(me, round.row, flip));
    }

    // "Next round" is for a person to tap. The host may, and the host is never a bot.
    case 'scored':
      return null;
  }
}

function h2hMove(play: H2HPlayView, me: PlayerId, random: Random): BotCommand | null {
  const round = play.round;
  switch (round.phase) {
    // The Judge's steps. Every Head to Head round is a Love It round.
    case 'lens':
      return chooseLens(round.lensOptions, random);
    case 'lock':
      return { type: 'lock', order: botOrder(me, round.cards, 'love') };
    case 'reveal':
      return { type: 'reveal', all: true };

    // The Guesser's steps. It guesses the Judge's order by its own taste.
    case 'guess':
      return arrangeThenLock(round.guess, botOrder(me, round.cards, 'love'));
    case 'second': {
      // The count says how many were right, not which ones. With any right, the bot leaves the
      // row alone. With none right, no card can stay where it is.
      if (round.firstCount !== 0 || round.firstGuess === null) return { type: 'submitGuess' };
      return arrangeThenLock(round.guess, everyCardMoved(round.firstGuess));
    }

    case 'scored':
      return null;
  }
}

/**
 * The command the player this view was made for would send now, if that player were a bot, or
 * null when the game isn't waiting on them or the move is one a bot leaves to people. The view
 * is everything it knows. `random` only chooses between Lens cards.
 */
export function botMoveFromView(view: GameView, random: Random): BotCommand | null {
  const me = view.you?.id;
  if (me === undefined || view.status !== 'playing' || view.play === null) return null;
  if (!actingNow(view).includes(me)) return null;
  return view.play.mode === 'h2h' ? h2hMove(view.play, me, random) : standardMove(view, view.play, me, random);
}

// ---------------------------------------------------------------------------
// From the server's side: the full game in, the bots' moves out
// ---------------------------------------------------------------------------

/** The command this bot makes now, or null. A player who isn't a bot never gets one. */
export function botMove(game: Game, botId: PlayerId, random: Random): BotCommand | null {
  if (!isBotPlayer(game, botId)) return null;
  // The bot's own view is the only thing that crosses into the brain.
  return botMoveFromView(viewFor(game, botId, NOBODY), random);
}

/**
 * The next move any bot has, or null when no bot has one. The server applies it and asks
 * again, until the game is waiting on a person.
 */
export function nextBotMove(game: Game, random: Random): BotMove | null {
  if (game.status !== 'playing' || !game.players.some((player) => player.bot === true)) return null;
  for (const id of actingNow(viewFor(game, null, NOBODY))) {
    const command = botMove(game, id, random);
    if (command !== null) return { by: id, command };
  }
  return null;
}
