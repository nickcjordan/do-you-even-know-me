// For tests only: a real game, played with the real engine, so the helpers under test read
// the views a phone would actually get.

import { applyCommand, createGame, viewFor } from '@dykm/engine';
import type { Command, Game, GameView, PlayerId } from '@dykm/engine';

/** A small seeded random number generator, so every run deals the same cards. */
function seeded(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export class TestGame {
  game: Game;
  private now = 1000;
  private readonly random = seeded(7);
  /** Players whose phones are away. Everyone else is here. */
  away = new Set<PlayerId>();

  /** `count` players p1.. named P1.., p1 hosting and judging first, already started. */
  constructor(count: number, options: { start?: boolean; casual?: boolean; versus?: boolean } = {}) {
    this.game = createGame('TEST', this.now);
    for (let i = 1; i <= count; i++) this.do(null, { type: 'join', playerId: `p${i}`, name: `P${i}` });
    if (options.casual) this.do('p1', { type: 'setOptions', options: { casual: true } });
    if (options.versus) this.do('p1', { type: 'setOptions', options: { h2hScoring: 'versus' } });
    if (options.start === false) return;
    this.do('p1', { type: 'setFirstJudge', playerId: 'p1' });
    this.do('p1', { type: 'start' });
  }

  do(by: PlayerId | null, command: Command): void {
    this.now += 1000;
    const result = applyCommand(this.game, by, command, { now: this.now, random: this.random });
    if (!result.ok) throw new Error(`${command.type} by ${String(by)} was refused: ${result.error}`);
    this.game = result.game;
  }

  /** What one device sees. null is a device that isn't a player: the spectator's view. */
  view(viewer: PlayerId | null = null): GameView {
    const here = new Set(this.game.players.map((player) => player.id).filter((id) => !this.away.has(id)));
    return viewFor(this.game, viewer, here);
  }

  /** The Judge of the round in play. */
  get judge(): PlayerId {
    const play = this.game.play;
    if (play === null) throw new Error('the game has not started');
    return play.mode === 'h2h' ? play.round.judge : play.round.judgePlayer;
  }

  /** Standard and Team Play: flip, and choose a Lens unless the game is casual. Leaves the round in 'pick'. */
  toPick(): void {
    this.do(this.judge, { type: 'flip' });
    if (this.standard().round.phase === 'lens') {
      this.do(this.judge, { type: 'chooseLens', lens: this.standard().round.lensOptions[0] ?? 0 });
    }
  }

  /** One seat picks the first cards in its hand. */
  pick(seat: number): void {
    const play = this.standard();
    const member = play.seats[seat]?.members[0];
    if (member === undefined) throw new Error(`no seat ${seat}`);
    this.do(member, { type: 'pick', cards: (play.seats[seat]?.hand ?? []).slice(0, play.round.cardsEach) });
  }

  /** Every seat that hasn't picked does. Leaves the round in 'lock'. */
  allPick(): void {
    for (const seat of this.standard().round.playingSeats) {
      if (this.standard().round.picks[seat] === undefined) this.pick(seat);
    }
  }

  /** The Judge locks the row as it lies. Leaves the round in 'guess' (or 'reveal' in a tiebreak). */
  lock(): void {
    this.do(this.judge, { type: 'lock', order: this.standard().round.row ?? [] });
  }

  standard() {
    const play = this.game.play;
    if (play === null || play.mode === 'h2h') throw new Error('not a Standard or Team Play game');
    return play;
  }

  h2h() {
    const play = this.game.play;
    if (play === null || play.mode !== 'h2h') throw new Error('not a Head to Head game');
    return play;
  }
}
