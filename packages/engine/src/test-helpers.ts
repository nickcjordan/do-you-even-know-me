// Shared by the engine's tests. Not exported from the package.

import { expect } from 'vitest';
import { applyCommand, createGame } from './game.js';
import type { CardId, Command, Game, H2HPlay, PlayerId, SeatIndex, StandardPlay } from './types.js';
import { shuffle } from './util.js';

/** A small seeded random number generator, so every test run plays out the same way. */
export function seeded(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function deepFreeze<T>(value: T): T {
  if (value !== null && typeof value === 'object' && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const key of Object.keys(value)) deepFreeze((value as Record<string, unknown>)[key]);
  }
  return value;
}

export interface Move {
  by: PlayerId;
  command: Command;
}

/** A game plus the clock and dice the tests feed it. */
export class Table {
  game: Game;
  random: () => number;
  now = 1000;

  constructor(seed = 1, code = 'TEST') {
    this.random = seeded(seed);
    this.game = createGame(code, this.now);
  }

  /** Apply a command that must be accepted. The game going in is frozen, to prove it is never changed. */
  do(by: PlayerId | null, command: Command): Game {
    const before = deepFreeze(this.game);
    this.now += 1000;
    const result = applyCommand(before, by, command, { now: this.now, random: this.random });
    if (!result.ok) throw new Error(`${command.type} by ${String(by)} was refused: ${result.error}`);
    expect(result.game.version).toBe(before.version + 1);
    expect(result.game.updatedAt).toBe(this.now);
    expect(result.game.log.length).toBe(before.log.length + 1);
    expect(result.game.log[result.game.log.length - 1]?.at).toBe(this.now);
    this.game = result.game;
    return this.game;
  }

  /** Apply a command that must be refused. Returns the message. */
  refuse(by: PlayerId | null, command: Command): string {
    const before = deepFreeze(this.game);
    const snapshot = JSON.stringify(before);
    const result = applyCommand(before, by, command, { now: this.now + 1, random: this.random });
    if (result.ok) throw new Error(`${command.type} by ${String(by)} should have been refused`);
    expect(JSON.stringify(this.game)).toBe(snapshot);
    expect(typeof result.error).toBe('string');
    expect(result.error.length).toBeGreaterThan(0);
    return result.error;
  }

  /** Join `count` players with ids p1.. and names P1.. */
  seat(count: number): PlayerId[] {
    const ids: PlayerId[] = [];
    for (let i = 1; i <= count; i++) {
      const id = `p${i}`;
      this.do(null, { type: 'join', playerId: id, name: `P${i}` });
      ids.push(id);
    }
    return ids;
  }

  /** Join players, pick the first Judge, set options, and start. The host is p1. */
  start(count: number, opts: { first?: PlayerId; casual?: boolean; versus?: boolean } = {}): PlayerId[] {
    const ids = this.seat(count);
    if (opts.casual !== undefined) this.do('p1', { type: 'setOptions', options: { casual: opts.casual } });
    if (opts.versus !== undefined) {
      this.do('p1', { type: 'setOptions', options: { h2hScoring: opts.versus ? 'versus' : 'together' } });
    }
    this.do('p1', { type: 'setFirstJudge', playerId: opts.first ?? 'p1' });
    this.do('p1', { type: 'start' });
    return ids;
  }

  get std(): StandardPlay {
    const play = this.game.play;
    if (play === null || play.mode === 'h2h') throw new Error('not a Standard or Team Play game');
    return play;
  }

  get h2h(): H2HPlay {
    const play = this.game.play;
    if (play === null || play.mode !== 'h2h') throw new Error('not a Head to Head game');
    return play;
  }

  /** Change the stored game directly, to set up a situation (a tie, a thin deck). */
  edit(change: (game: Game) => void): void {
    const copy = JSON.parse(JSON.stringify(this.game)) as Game;
    change(copy);
    this.game = copy;
  }

  // ----- Standard and Team Play shortcuts -----

  judge(): PlayerId {
    return this.std.round.judgePlayer;
  }

  /** The first member of a seat. */
  member(seat: SeatIndex): PlayerId {
    const id = this.std.seats[seat]?.members[0];
    if (id === undefined) throw new Error(`no seat ${seat}`);
    return id;
  }

  hand(seat: SeatIndex): CardId[] {
    return this.std.seats[seat]?.hand ?? [];
  }

  /** Flip, and pick the first Lens unless the game is casual. Leaves the round in 'pick'. */
  toPick(): void {
    this.do(this.judge(), { type: 'flip' });
    if (this.std.round.phase === 'lens') {
      this.do(this.judge(), { type: 'chooseLens', lens: this.std.round.lensOptions[0] as number });
    }
  }

  /** Every playing seat picks the first cards in its hand. Leaves the round in 'lock'. */
  allPick(): void {
    for (const seat of this.std.round.playingSeats) {
      if (this.std.round.picks[seat] !== undefined) continue;
      this.do(this.member(seat), { type: 'pick', cards: this.hand(seat).slice(0, this.std.round.cardsEach) });
    }
  }

  /** From 'flip' to 'lock'. */
  toLock(): void {
    this.toPick();
    this.allPick();
  }

  /** Play a whole round the plain way: the Judge keeps the row as dealt, and so does the table. */
  playRound(): void {
    this.toLock();
    const row = this.std.round.row as CardId[];
    this.do(this.judge(), { type: 'lock', order: row });
    if (!this.std.round.tiebreak) this.do(this.member(this.std.round.playingSeats[0] as number), { type: 'submitGuess' });
    this.do(this.judge(), { type: 'reveal', all: true });
  }

  // ----- Head to Head shortcuts -----

  /**
   * Play one Head to Head round up to 'scored'. `first` and `second` are how many cards the
   * Guesser gets right on each guess (0, 1, 2, 3, or 5: exactly 4 of 5 can't happen).
   */
  playH2HRound(first: number, second: number = first): void {
    const round = this.h2h.round;
    this.do(round.judge, { type: 'chooseLens', lens: round.lensOptions[0] as number });
    const order = this.h2h.round.cards.slice().reverse();
    this.do(round.judge, { type: 'lock', order });
    this.do(round.guesser, { type: 'setGuess', order: withRight(order, first) });
    this.do(round.guesser, { type: 'submitGuess' });
    if (this.h2h.round.phase === 'second') {
      this.do(round.guesser, { type: 'setGuess', order: withRight(order, second) });
      this.do(round.guesser, { type: 'submitGuess' });
    }
    this.do(round.judge, { type: 'reveal', all: true });
  }
}

/** An arrangement of `order` with exactly `right` cards in the right spot. */
export function withRight(order: CardId[], right: number): CardId[] {
  const n = order.length;
  if (right === n) return order.slice();
  const moved = n - right;
  if (moved < 2) throw new Error(`can't get exactly ${right} of ${n} right`);
  // Keep the first `right` cards, and turn the rest one step so none of them stays put.
  const tail = order.slice(right);
  return [...order.slice(0, right), ...tail.slice(1), tail[0] as CardId];
}

/**
 * What a made-up player would do next, picked at random: enough to drive any game to its end.
 * Returns null when the game is over or hasn't started.
 */
export function nextMove(game: Game, random: () => number, opts: { tokens?: boolean } = {}): Move | null {
  if (game.status !== 'playing' || game.play === null) return null;
  const pickOne = <T>(items: readonly T[]): T => items[Math.floor(random() * items.length)] as T;
  const casual = game.lobby.options.casual;
  const tokens = opts.tokens !== false && !casual;

  if (game.play.mode === 'h2h') {
    const round = game.play.round;
    switch (round.phase) {
      case 'lens':
        return { by: round.judge, command: { type: 'chooseLens', lens: pickOne(round.lensOptions) } };
      case 'lock':
        return { by: round.judge, command: { type: 'lock', order: shuffle(round.cards, random) } };
      case 'guess':
      case 'second':
        if (random() < 0.6) return { by: round.guesser, command: { type: 'setGuess', order: shuffle(round.cards, random) } };
        return { by: round.guesser, command: { type: 'submitGuess' } };
      case 'reveal':
        return { by: round.judge, command: { type: 'reveal', all: true } };
      case 'scored':
        return { by: random() < 0.5 ? round.judge : (game.hostId as PlayerId), command: { type: 'nextRound' } };
    }
  }

  const play = game.play;
  const round = play.round;
  const anyoneFrom = (seat: SeatIndex): PlayerId => pickOne(play.seats[seat]?.members ?? []);
  const maybeDoubleDown = (): Move | null => {
    if (!tokens || round.tiebreak || round.revealed > 0 || random() > 0.2) return null;
    const open = round.playingSeats.filter((seat) => play.seats[seat]?.doubleDownUsed === false);
    return open.length === 0 ? null : { by: anyoneFrom(pickOne(open)), command: { type: 'doubleDown' } };
  };

  switch (round.phase) {
    case 'flip':
      return { by: round.judgePlayer, command: { type: 'flip' } };
    case 'lens':
      return { by: round.judgePlayer, command: { type: 'chooseLens', lens: pickOne(round.lensOptions) } };
    case 'pick': {
      const seat = pickOne(round.playingSeats.filter((s) => round.picks[s] === undefined));
      const by = anyoneFrom(seat);
      if (tokens && !round.tiebreak && play.seats[seat]?.mulliganUsed === false && random() < 0.2) {
        return { by, command: { type: 'mulligan' } };
      }
      const cards = shuffle(play.seats[seat]?.hand ?? [], random).slice(0, round.cardsEach);
      return { by, command: { type: 'pick', cards } };
    }
    case 'lock':
      return maybeDoubleDown() ?? { by: round.judgePlayer, command: { type: 'lock', order: shuffle(round.row ?? [], random) } };
    case 'guess': {
      const double = maybeDoubleDown();
      if (double !== null) return double;
      const by = anyoneFrom(pickOne(round.playingSeats));
      if (random() < 0.6) return { by, command: { type: 'setGuess', order: shuffle(round.row ?? [], random) } };
      return { by, command: { type: 'submitGuess' } };
    }
    case 'reveal':
      return maybeDoubleDown() ?? { by: round.judgePlayer, command: { type: 'reveal', all: random() < 0.3 } };
    case 'scored':
      return { by: random() < 0.5 ? round.judgePlayer : (game.hostId as PlayerId), command: { type: 'nextRound' } };
  }
}

/**
 * Drive a started game to its end with made-up moves, calling `each` after every one.
 * The made-up players share the table's dice unless `opts.dice` gives them their own.
 */
export function playOut(
  table: Table,
  each?: (game: Game, move: Move) => void,
  opts: { tokens?: boolean; dice?: () => number } = {},
): void {
  for (let guard = 0; guard < 5000; guard++) {
    const move = nextMove(table.game, opts.dice ?? table.random, opts);
    if (move === null) return;
    table.do(move.by, move.command);
    each?.(table.game, move);
  }
  throw new Error('the game never ended');
}
