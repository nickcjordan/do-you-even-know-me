import { actingNow, applyCommand, createGame, nextBotMove, viewFor } from '@dykm/engine';
import type { Command, Game, GameView, PlayerId } from '@dykm/engine';
import { describe, expect, it } from 'vitest';
import {
  NOBODY,
  THE_PHONE,
  afterTurn,
  sharedView,
  heldHere,
  phoneTurn,
  stepOf,
  tableView,
  waitingOnOthers,
  type PhoneState,
  type PhoneTurn,
} from './sharedPhone';
import { guessEndsAt } from './useCountdown';

// ---------------------------------------------------------------------------
// A real game to take views from, and a stand-in for the phone
// ---------------------------------------------------------------------------

function seeded(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 4294967296;
  };
}

const nobody = new Set<string>();

class Table {
  game: Game = createGame('TEST', 0);
  private readonly random: () => number;
  private now = 0;

  constructor(seed: number) {
    this.random = seeded(seed);
  }

  do(by: PlayerId | null, command: Command): void {
    const result = applyCommand(this.game, by, command, { now: ++this.now, random: this.random });
    if (!result.ok) throw new Error(`${by} was refused ${command.type}: ${result.error}`);
    this.game = result.game;
  }

  view(viewer: PlayerId | null): GameView {
    // Through JSON, as a phone gets it.
    return JSON.parse(JSON.stringify(viewFor(this.game, viewer, nobody))) as GameView;
  }
}

interface Setup {
  players: number;
  bots?: number;
  first?: PlayerId;
  casual?: boolean;
}

/** A started game: p1 hosts, then p2, p3…, then any bots. */
function started(seed: number, { players, bots = 0, first = 'p1', casual = false }: Setup): Table {
  const t = new Table(seed);
  for (let i = 1; i <= players; i++) t.do(null, { type: 'join', playerId: `p${i}`, name: `P${i}` });
  for (let i = 0; i < bots; i++) t.do('p1', { type: 'addBot' });
  if (casual) t.do('p1', { type: 'setOptions', options: { casual: true } });
  t.do('p1', { type: 'setFirstJudge', playerId: first });
  t.do('p1', { type: 'start' });
  return t;
}

/** The least the player this view is for can do now. */
function tap(view: GameView): Command {
  const play = view.play;
  if (play === null) throw new Error('not started');
  if (play.mode === 'h2h') {
    const round = play.round;
    switch (round.phase) {
      case 'lens':
        return { type: 'chooseLens', lens: round.lensOptions[0] as number };
      case 'lock':
        return { type: 'lock', order: round.cards };
      case 'guess':
      case 'second':
        return { type: 'submitGuess' };
      case 'reveal':
        return { type: 'reveal', all: true };
      case 'scored':
        return { type: 'nextRound' };
    }
  }
  const round = play.round;
  switch (round.phase) {
    case 'flip':
      return { type: 'flip' };
    case 'lens':
      return { type: 'chooseLens', lens: round.lensOptions[0] as number };
    case 'pick':
      return { type: 'pick', cards: play.you.hand.slice(0, round.cardsEach) };
    case 'lock':
      return { type: 'lock', order: round.row ?? [] };
    case 'guess':
      return { type: 'submitGuess' };
    case 'reveal':
      return { type: 'reveal', all: true };
    case 'scored':
      return { type: 'nextRound' };
  }
}

/**
 * What PhoneScreen does, without React: it keeps the state, forgets "I'm …" when the screen
 * moves on, and switches player when the answer is `switching`.
 */
class Phone {
  state: PhoneState = NOBODY;
  /** Every time the phone asked the server to show another player. */
  claims: PlayerId[] = [];

  constructor(
    private readonly table: Table,
    readonly held: PlayerId[],
    public onScreen: PlayerId | null,
  ) {}

  view(): GameView {
    return this.table.view(this.onScreen);
  }

  /** What is on the screen once everything has settled. */
  screen(): PhoneTurn {
    for (let guard = 0; guard < 10; guard++) {
      const turn = phoneTurn(this.view(), this.held, this.state);
      this.state = afterTurn(this.state, turn);
      if (turn.kind !== 'switching') return turn;
      this.claims.push(turn.to);
      this.onScreen = turn.to;
    }
    throw new Error('the phone never settled');
  }

  /** Someone taps "I'm …". */
  iAm(id: PlayerId): PhoneTurn {
    this.state = { ...this.state, confirmed: id };
    return this.screen();
  }

  /** Someone asks for their own screen. */
  ask(id: PlayerId): PhoneTurn {
    this.state = { confirmed: null, asked: { player: id, step: stepOf(this.view()) } };
    return this.screen();
  }

  hide(): PhoneTurn {
    this.state = NOBODY;
    return this.screen();
  }

  /** The player on screen makes a move. */
  act(command: Command): void {
    this.table.do(this.onScreen, command);
  }
}

// ---------------------------------------------------------------------------

describe('a phone with one player', () => {
  it('is left alone, in the lobby, in play, and at the end', () => {
    const lobby = new Table(1);
    lobby.do(null, { type: 'join', playerId: 'p1', name: 'P1' });
    lobby.do(null, { type: 'join', playerId: 'p2', name: 'P2' });
    expect(phoneTurn(lobby.view('p1'), ['p1'], NOBODY)).toEqual({ kind: 'solo' });
    expect(phoneTurn(lobby.view('p1'), [], NOBODY)).toEqual({ kind: 'solo' });
    // Not in yet: the join form, as ever.
    expect(phoneTurn(lobby.view(null), [], NOBODY)).toEqual({ kind: 'solo' });

    const t = started(1, { players: 3 });
    for (let guard = 0; guard < 400 && t.game.status !== 'finished'; guard++) {
      expect(phoneTurn(t.view('p2'), ['p2'], NOBODY)).toEqual({ kind: 'solo' });
      const up = actingNow(t.view(null))[0] as PlayerId;
      t.do(up, tap(t.view(up)));
    }
    expect(t.game.status).toBe('finished');
    expect(phoneTurn(t.view('p2'), ['p2'], NOBODY)).toEqual({ kind: 'solo' });
  });

  it('holds nobody it only has a stale or made-up id for, and never a bot', () => {
    const t = started(2, { players: 2, bots: 1, first: 'p2' });
    const bot = t.game.players.find((player) => player.bot)?.id as string;
    const view = t.view('p1');
    expect(heldHere(view, ['p1', 'gone', bot])).toEqual(['p1']);
    expect(phoneTurn(view, ['p1', 'gone', bot], NOBODY)).toEqual({ kind: 'solo' });
    // The player on screen counts even before the stored list has them.
    expect(heldHere(view, [])).toEqual(['p1']);
    expect(heldHere(view, ['p2'])).toEqual(['p1', 'p2']);
  });
});

describe('a shared phone in the lobby', () => {
  it('is open: nothing there is private', () => {
    const t = new Table(3);
    for (const id of ['p1', 'p2', 'p3']) t.do(null, { type: 'join', playerId: id, name: id.toUpperCase() });
    expect(phoneTurn(t.view('p1'), ['p1', 'p3'], NOBODY)).toEqual({ kind: 'open' });
    expect(phoneTurn(t.view('p3'), ['p1', 'p3'], NOBODY)).toEqual({ kind: 'open' });
  });

  it('shows another player it holds when the one on screen leaves', () => {
    const t = new Table(4);
    for (const id of ['p1', 'p2', 'p3']) t.do(null, { type: 'join', playerId: id, name: id.toUpperCase() });
    t.do('p3', { type: 'leave' });
    // The phone was showing p3, who is gone: its view has no "you".
    expect(phoneTurn(t.view(null), ['p1', 'p3'], NOBODY)).toEqual({ kind: 'switching', to: 'p1', asked: false });
    // Once it shows p1 it holds only one player, and is an ordinary phone again.
    expect(phoneTurn(t.view('p1'), ['p1', 'p3'], NOBODY)).toEqual({ kind: 'solo' });
  });
});

describe('passing the phone in a Standard game with everyone on it', () => {
  const held = ['p1', 'p2', 'p3'];

  it('asks for the phone to go to whoever is up, and shows them only after "I’m …"', () => {
    const t = started(10, { players: 3, first: 'p1' });
    const phone = new Phone(t, held, 'p2');

    // Flip: the Judge is up, and the phone is showing someone else.
    expect(phone.screen()).toEqual({ kind: 'handover', to: 'p1', others: [], asked: false });
    expect(phone.claims).toEqual([]);
    expect(phone.onScreen).toBe('p2');

    expect(phone.iAm('p1')).toEqual({ kind: 'play', player: 'p1', asked: false });
    expect(phone.claims).toEqual(['p1']);

    // The Judge carries on through their own steps without being asked again.
    phone.act({ type: 'flip' });
    expect(phone.screen()).toEqual({ kind: 'play', player: 'p1', asked: false });
    phone.act(tap(phone.view()));

    // Picking: both of the others are up. The Judge's screen is gone at once.
    expect(phone.screen()).toEqual({ kind: 'handover', to: 'p2', others: ['p3'], asked: false });
    expect(phone.state.confirmed).toBeNull();

    // Either may take it first.
    expect(phone.iAm('p3')).toEqual({ kind: 'play', player: 'p3', asked: false });
    phone.act(tap(phone.view()));
    // p3's cards are in, so p3's screen (which shows them) is replaced straight away.
    expect(phone.screen()).toEqual({ kind: 'handover', to: 'p2', others: [], asked: false });
    expect(phone.iAm('p2')).toEqual({ kind: 'play', player: 'p2', asked: false });
    phone.act(tap(phone.view()));

    // Back to the Judge to sort the row. The earlier "I'm P1" no longer counts.
    expect(phone.screen()).toEqual({ kind: 'handover', to: 'p1', others: [], asked: false });
    expect(phone.iAm('p1')).toEqual({ kind: 'play', player: 'p1', asked: false });
    phone.act(tap(phone.view()));
  });

  it('needs no handover for the table’s guess, and never has the Judge arranging it', () => {
    const t = started(11, { players: 3, first: 'p1' });
    const phone = new Phone(t, held, 'p1');
    phone.screen();
    phone.iAm('p1');
    phone.act({ type: 'flip' });
    phone.act(tap(phone.view()));
    for (const id of ['p2', 'p3']) t.do(id, tap(t.view(id)));
    phone.screen();
    phone.iAm('p1');
    phone.act(tap(phone.view()));

    // The Judge just locked in on this phone. The guess comes up with no tap, as a guesser.
    const claimsBefore = phone.claims.length;
    expect(phone.screen()).toEqual({ kind: 'shared', as: 'p2' });
    expect(phone.claims.slice(claimsBefore)).toEqual(['p2']);
    expect(phone.state.confirmed).toBeNull();

    // What is drawn has nothing of p2's own in it.
    const real = phone.view();
    const shown = sharedView(real);
    if (real.play?.mode !== 'standard' || shown.play?.mode !== 'standard') throw new Error('expected Standard');
    expect(Object.keys(real.play.round.owners).length).toBeGreaterThan(0);
    expect(real.play.you.canDoubleDown).toBe(true);
    expect(shown.play.round.owners).toEqual({});
    expect(real.play.you.seat).not.toBeNull();
    expect(shown.play.you).toEqual({ role: 'player', seat: null, hand: [], picks: null, canMulligan: false, canDoubleDown: false });
    // Nor does the screen call anyone "you": it is for whoever is holding the phone.
    expect(shown.you).toEqual({ id: THE_PHONE, isHost: false });
    expect(shown.players.some((player) => player.id === THE_PHONE)).toBe(false);
    expect(shown.play.round.guess).toEqual(real.play.round.guess);

    // Moving a card and locking the guess both work from here.
    const row = real.play.round.row as number[];
    phone.act({ type: 'setGuess', order: [...row].reverse() });
    expect(phone.screen()).toEqual({ kind: 'shared', as: 'p2' });
    phone.act({ type: 'submitGuess' });

    // The Reveal is the Judge's, so the phone goes back.
    expect(phone.screen()).toEqual({ kind: 'handover', to: 'p1', others: [], asked: false });
  });

  it('lets a player ask for their own screen during the guess, for a Double Down', () => {
    const t = started(12, { players: 3, first: 'p1' });
    const phone = new Phone(t, held, 'p1');
    t.do('p1', { type: 'flip' });
    t.do('p1', tap(t.view('p1')));
    for (const id of ['p2', 'p3']) t.do(id, tap(t.view(id)));
    t.do('p1', tap(t.view('p1')));
    expect(phone.screen()).toEqual({ kind: 'shared', as: 'p2' });

    // p3 asks. It is still a handover: p3 has to take the phone and say so.
    expect(phone.ask('p3')).toEqual({ kind: 'handover', to: 'p3', others: [], asked: true });
    expect(phone.iAm('p3')).toEqual({ kind: 'play', player: 'p3', asked: true });
    phone.act({ type: 'doubleDown' });
    expect(phone.screen()).toEqual({ kind: 'play', player: 'p3', asked: true });

    // Done: back to the shared guess, with p3 holding the phone.
    expect(phone.hide()).toEqual({ kind: 'shared', as: 'p3' });

    // Backing out of an asking shows nobody's screen.
    expect(phone.ask('p2')).toEqual({ kind: 'handover', to: 'p2', others: [], asked: true });
    expect(phone.hide()).toEqual({ kind: 'shared', as: 'p3' });

    // The Judge may look at their own screen too, but is never put on the guess.
    expect(phone.ask('p1')).toEqual({ kind: 'handover', to: 'p1', others: [], asked: true });
    expect(phone.iAm('p1')).toEqual({ kind: 'play', player: 'p1', asked: true });
    expect(phone.hide()).toEqual({ kind: 'shared', as: 'p2' });
  });

  it('keeps the table’s timer on every screen of the guess, and can say “time’s up” for whoever it is showing', () => {
    const t = started(15, { players: 3, first: 'p1' });
    const phone = new Phone(t, held, 'p1');
    t.do('p1', { type: 'flip' });
    t.do('p1', tap(t.view('p1')));
    for (const id of ['p2', 'p3']) t.do(id, tap(t.view(id)));
    t.do('p1', tap(t.view('p1')));
    expect(phone.screen()).toEqual({ kind: 'shared', as: 'p2' });

    const ends = guessEndsAt(phone.view());
    if (ends === null) throw new Error('expected the guess to be on the clock');
    // The shared row and the neutral table are drawn from these views, and both keep the time.
    expect(guessEndsAt(sharedView(phone.view()))).toBe(ends);
    expect(guessEndsAt(tableView(phone.view()))).toBe(ends);

    // While the phone is on its way to someone, and while it shows a player's own screen (the
    // Judge's too), it is still a player's phone with the guess on the clock. PhoneScreen needs
    // no more than that to say "time's up".
    for (const id of ['p3', 'p1']) {
      expect(phone.ask(id)).toMatchObject({ kind: 'handover', to: id });
      expect(phone.view().you).not.toBeNull();
      expect(guessEndsAt(phone.view())).toBe(ends);
      expect(phone.iAm(id)).toMatchObject({ kind: 'play', player: id });
      expect(guessEndsAt(phone.view())).toBe(ends);
    }

    // The phone is showing the Judge when the time runs out, and the server takes it from them.
    expect(phone.onScreen).toBe('p1');
    const closed = applyCommand(t.game, phone.onScreen, { type: 'timeUp' }, { now: ends, random: () => 0 });
    expect(closed.ok).toBe(true);
    if (closed.ok) expect(closed.game.play?.round.phase).toBe('reveal');
  });

  it('ends an asking when the step ends, without a tap', () => {
    const t = started(13, { players: 3, first: 'p1' });
    const phone = new Phone(t, held, 'p1');
    t.do('p1', { type: 'flip' });
    t.do('p1', tap(t.view('p1')));
    for (const id of ['p2', 'p3']) t.do(id, tap(t.view(id)));
    t.do('p1', tap(t.view('p1')));
    phone.screen();
    phone.ask('p3');
    expect(phone.iAm('p3')).toEqual({ kind: 'play', player: 'p3', asked: true });

    // Someone locks the guess from another device while p3's screen is up.
    t.do('p2', { type: 'submitGuess' });
    expect(phone.screen()).toEqual({ kind: 'handover', to: 'p1', others: [], asked: false });
    expect(phone.state).toEqual(NOBODY);
  });

  it('goes from the Judge’s Reveal to the scores without a tap, then asks for the next Judge', () => {
    const t = started(14, { players: 3, first: 'p1' });
    const phone = new Phone(t, held, 'p1');
    t.do('p1', { type: 'flip' });
    t.do('p1', tap(t.view('p1')));
    for (const id of ['p2', 'p3']) t.do(id, tap(t.view(id)));
    t.do('p1', tap(t.view('p1')));
    t.do('p2', { type: 'submitGuess' });

    expect(phone.screen()).toEqual({ kind: 'handover', to: 'p1', others: [], asked: false });
    phone.iAm('p1');
    phone.act({ type: 'reveal', all: true });
    // The scores are for the whole table. The Judge is still the one on the phone, and may move on.
    expect(phone.screen()).toEqual({ kind: 'shared', as: 'p1' });
    expect(phone.state.confirmed).toBeNull();
    phone.act({ type: 'nextRound' });

    const next = t.view(null).play;
    if (next?.mode !== 'standard') throw new Error('expected Standard');
    const judge = next.round.judgePlayer;
    expect(judge).not.toBe('p1');
    expect(phone.screen()).toEqual({ kind: 'handover', to: judge, others: [], asked: false });
  });

  it('hides a screen on request, and wants "I’m …" again to bring it back', () => {
    const t = started(15, { players: 3, first: 'p1' });
    const phone = new Phone(t, held, 'p1');
    phone.screen();
    expect(phone.iAm('p1')).toEqual({ kind: 'play', player: 'p1', asked: false });
    expect(phone.hide()).toEqual({ kind: 'handover', to: 'p1', others: [], asked: false });
  });

  it('asks again after the page is loaded afresh, even though the server still shows the same player', () => {
    const t = started(16, { players: 3, first: 'p1' });
    // A fresh page: the server sends p1's view straight away, and nobody has tapped anything.
    const phone = new Phone(t, held, 'p1');
    expect(phone.screen()).toEqual({ kind: 'handover', to: 'p1', others: [], asked: false });
    expect(phone.claims).toEqual([]);
  });
});

describe('a mixed game: two on one phone, one on their own', () => {
  const held = ['p1', 'p2'];

  it('shows the neutral table screen while the game waits on someone else', () => {
    const t = started(20, { players: 3, first: 'p3' });
    const phone = new Phone(t, held, 'p2');
    expect(phone.screen()).toEqual({ kind: 'table' });
    expect(waitingOnOthers(phone.view(), held)).toEqual(['p3']);

    t.do('p3', { type: 'flip' });
    expect(phone.screen()).toEqual({ kind: 'table' });
    t.do('p3', tap(t.view('p3')));

    // Now both of this phone's players pick, one after the other.
    expect(phone.screen()).toEqual({ kind: 'handover', to: 'p1', others: ['p2'], asked: false });
    phone.iAm('p1');
    phone.act(tap(phone.view()));
    expect(phone.screen()).toEqual({ kind: 'handover', to: 'p2', others: [], asked: false });
    phone.iAm('p2');
    phone.act(tap(phone.view()));

    // The Judge sorts on their own phone. This one goes neutral, with p2's picks out of sight.
    expect(phone.screen()).toEqual({ kind: 'table' });
    expect(phone.state.confirmed).toBeNull();
    t.do('p3', tap(t.view('p3')));

    // The guess: the phone is already showing a guesser, so nothing to switch.
    const claims = phone.claims.length;
    expect(phone.screen()).toEqual({ kind: 'shared', as: 'p2' });
    expect(phone.claims.length).toBe(claims);
    phone.act({ type: 'submitGuess' });

    expect(phone.screen()).toEqual({ kind: 'table' });
    t.do('p3', { type: 'reveal', all: true });

    // Scored: the Judge (p3) or the host (p1) moves on. The scores are for everyone, so the
    // phone shows them at once, as the host, with nobody asked to pass anything.
    expect(waitingOnOthers(phone.view(), held)).toEqual(['p3']);
    const before = phone.claims.length;
    expect(phone.screen()).toEqual({ kind: 'shared', as: 'p1' });
    expect(phone.claims.slice(before)).toEqual(['p1']);
    phone.act({ type: 'nextRound' });
    // A new round, and p1 is its Judge: that does take a handover, though p1 is on screen.
    const next = t.view(null).play;
    if (next?.mode !== 'standard') throw new Error('expected Standard');
    expect(next.round.judgePlayer).toBe('p1');
    expect(phone.screen()).toEqual({ kind: 'handover', to: 'p1', others: [], asked: false });
  });

  it('lets a player ask for their own screen from the table screen', () => {
    const t = started(21, { players: 3, first: 'p3' });
    const phone = new Phone(t, held, 'p1');
    expect(phone.screen()).toEqual({ kind: 'table' });
    expect(phone.ask('p2')).toEqual({ kind: 'handover', to: 'p2', others: [], asked: true });
    expect(phone.iAm('p2')).toEqual({ kind: 'play', player: 'p2', asked: true });
    // The Judge flips on their own phone: a new step, and p2's screen is put away.
    t.do('p3', { type: 'flip' });
    expect(phone.screen()).toEqual({ kind: 'table' });
    expect(phone.state).toEqual(NOBODY);
  });

  it('takes everything private out of the table screen', () => {
    const t = started(22, { players: 3, first: 'p1' });
    t.do('p1', { type: 'flip' });

    // The Judge's own view while choosing a Lens holds the options.
    const lens = t.view('p1');
    if (lens.play?.mode !== 'standard') throw new Error('expected Standard');
    expect(lens.play.round.lensOptions.length).toBeGreaterThan(0);
    const lensShown = tableView(lens);
    if (lensShown.play?.mode !== 'standard') throw new Error('expected Standard');
    expect(lensShown.play.round.lensOptions).toEqual([]);

    t.do('p1', tap(lens));
    for (const id of ['p2', 'p3']) t.do(id, tap(t.view(id)));
    t.do('p1', tap(t.view('p1')));

    // In the guess, the Judge's view holds their order and a player's holds which cards are theirs.
    for (const id of ['p1', 'p2']) {
      const real = t.view(id);
      const shown = tableView(real);
      if (real.play?.mode !== 'standard' || shown.play?.mode !== 'standard') throw new Error('expected Standard');
      expect(shown.play.you).toEqual({ role: 'spectator', seat: null, hand: [], picks: null, canMulligan: false, canDoubleDown: false });
      expect(shown.play.round.judgeOrder).toBeNull();
      expect(shown.play.round.owners).toEqual({});
      // It is what someone only watching is sent, give or take who is asking.
      expect(shown.play).toEqual(t.view(null).play);
      // The viewer is nobody by name, and still somebody, so nothing asks them to claim a seat.
      expect(shown.you).toEqual({ id: THE_PHONE, isHost: real.you?.isHost });
      // What is public stays: the row and the guess so far.
      expect(shown.play.round.row).toEqual(real.play.round.row);
      expect(shown.play.round.guess).toEqual(real.play.round.guess);
    }
    expect((t.view('p1').play as { round: { judgeOrder: unknown } }).round.judgeOrder).not.toBeNull();

    // Once a round is scored, all of it is public and is left as it is.
    t.do('p2', { type: 'submitGuess' });
    t.do('p1', { type: 'reveal', all: true });
    const scored = t.view('p2');
    const scoredShown = tableView(scored);
    if (scored.play?.mode !== 'standard' || scoredShown.play?.mode !== 'standard') throw new Error('expected Standard');
    expect(scoredShown.play.round).toEqual(scored.play.round);
    expect(Object.keys(scoredShown.play.round.owners).length).toBeGreaterThan(0);
  });
});

describe('Head to Head on one phone', () => {
  it('passes the phone at every change of turn, and hides the Judge’s order from the table screen', () => {
    const t = started(30, { players: 2, first: 'p1' });
    const phone = new Phone(t, ['p1', 'p2'], 'p1');

    expect(phone.screen()).toEqual({ kind: 'handover', to: 'p1', others: [], asked: false });
    phone.iAm('p1');
    phone.act(tap(phone.view()));
    expect(phone.screen()).toEqual({ kind: 'play', player: 'p1', asked: false });

    // The Judge's view holds their order once locked. The table view of it doesn't.
    phone.act(tap(phone.view()));
    const judges = t.view('p1');
    if (judges.play?.mode !== 'h2h') throw new Error('expected Head to Head');
    expect(judges.play.round.judgeOrder).not.toBeNull();
    const shown = tableView(judges);
    if (shown.play?.mode !== 'h2h') throw new Error('expected Head to Head');
    expect(shown.play.round.judgeOrder).toBeNull();
    expect(shown.play.you).toEqual({ role: 'spectator' });
    expect(shown.play).toEqual(t.view(null).play);

    // The guess is the Guesser's own here, not the table's: a handover like any other.
    expect(phone.screen()).toEqual({ kind: 'handover', to: 'p2', others: [], asked: false });
    expect(phone.iAm('p2')).toEqual({ kind: 'play', player: 'p2', asked: false });
  });
});

describe('the end of the game on a shared phone', () => {
  function finished(seed: number, players: number): Table {
    const t = started(seed, { players, casual: true });
    for (let guard = 0; guard < 600 && t.game.status !== 'finished'; guard++) {
      const up = actingNow(t.view(null))[0] as PlayerId;
      t.do(up, tap(t.view(up)));
    }
    expect(t.game.status).toBe('finished');
    return t;
  }

  it('shows the host, whose button "Play again" is, when the host is on this phone', () => {
    const t = finished(40, 3);
    expect(phoneTurn(t.view('p2'), ['p1', 'p2'], NOBODY)).toEqual({ kind: 'switching', to: 'p1', asked: false });
    expect(phoneTurn(t.view('p1'), ['p1', 'p2'], NOBODY)).toEqual({ kind: 'open' });
    // With the host on another phone, whoever is showing stays.
    expect(phoneTurn(t.view('p3'), ['p2', 'p3'], NOBODY)).toEqual({ kind: 'open' });
  });

  it('draws the results without a seat of anyone’s own', () => {
    const t = finished(41, 3);
    const shown = tableView(t.view('p1'));
    if (shown.play?.mode !== 'standard') throw new Error('expected Standard');
    expect(shown.play.you.role).toBe('spectator');
    expect(shown.play.you.hand).toEqual([]);
    // Nobody by name, but still the host: "Play again" is there to tap.
    expect(shown.you).toEqual({ id: THE_PHONE, isHost: true });
    expect(tableView(t.view('p2')).you).toEqual({ id: THE_PHONE, isHost: false });
  });
});

describe('a shared phone that is showing nobody', () => {
  it('quietly shows a player it holds, and still draws nothing of theirs', () => {
    const t = started(50, { players: 3, first: 'p1' });
    // Flip: p1 is up and on this phone.
    expect(phoneTurn(t.view(null), ['p1', 'p2'], NOBODY)).toEqual({ kind: 'switching', to: 'p1', asked: false });
    expect(phoneTurn(t.view('p1'), ['p1', 'p2'], NOBODY)).toEqual({ kind: 'handover', to: 'p1', others: [], asked: false });
    // Nobody on it is up: the first it holds.
    expect(phoneTurn(t.view(null), ['p2', 'p3'], NOBODY)).toEqual({ kind: 'switching', to: 'p2', asked: false });
    expect(phoneTurn(t.view('p2'), ['p2', 'p3'], NOBODY)).toEqual({ kind: 'table' });
  });
});

describe('what the phone remembers', () => {
  const confirmed = (id: PlayerId): PhoneState => ({ confirmed: id, asked: null });

  it('keeps "I’m …" only while that player’s screen is the one showing or on its way', () => {
    const kept = confirmed('p1');
    expect(afterTurn(kept, { kind: 'play', player: 'p1', asked: false })).toBe(kept);
    expect(afterTurn(kept, { kind: 'switching', to: 'p1', asked: false })).toBe(kept);
    for (const turn of [
      { kind: 'play', player: 'p2', asked: false },
      { kind: 'switching', to: 'p2', asked: false },
      { kind: 'handover', to: 'p1', others: [], asked: false },
      { kind: 'shared', as: 'p1' },
      { kind: 'table' },
      { kind: 'open' },
      { kind: 'solo' },
    ] satisfies PhoneTurn[]) {
      expect(afterTurn(kept, turn)).toEqual(NOBODY);
    }
  });

  it('keeps an asking only while it is being answered', () => {
    const asking: PhoneState = { confirmed: null, asked: { player: 'p2', step: 'playing:0:guess' } };
    expect(afterTurn(asking, { kind: 'handover', to: 'p2', others: [], asked: true })).toBe(asking);
    expect(afterTurn(asking, { kind: 'handover', to: 'p1', others: [], asked: false })).toEqual(NOBODY);
    expect(afterTurn(asking, { kind: 'table' })).toEqual(NOBODY);
    const answered: PhoneState = { ...asking, confirmed: 'p2' };
    expect(afterTurn(answered, { kind: 'play', player: 'p2', asked: true })).toBe(answered);
    expect(afterTurn(answered, { kind: 'shared', as: 'p2' })).toEqual(NOBODY);
  });

  it('never shows a screen for a tap by someone the game is not waiting on', () => {
    const t = started(60, { players: 3, first: 'p1' });
    // p2 says "I'm P2" during the flip, when only the Judge is up: it changes nothing.
    expect(phoneTurn(t.view('p2'), ['p1', 'p2', 'p3'], confirmed('p2'))).toEqual({
      kind: 'handover',
      to: 'p1',
      others: [],
      asked: false,
    });
    // An asking for a player this phone doesn't hold is ignored too.
    const asking: PhoneState = { confirmed: 'p3', asked: { player: 'p3', step: stepOf(t.view('p2')) } };
    expect(phoneTurn(t.view('p2'), ['p1', 'p2'], asking)).toEqual({ kind: 'handover', to: 'p1', others: [], asked: false });
  });
});

// ---------------------------------------------------------------------------
// Whole games, checking every screen on the way
// ---------------------------------------------------------------------------

interface Played {
  handovers: number;
  guesses: number;
  scores: number;
  tables: number;
}

/**
 * Plays a started game to its end with one shared phone, doing only what the phone offers:
 * "I'm …" on a handover, the player's move on their own screen, locking the shared guess.
 * Players who aren't on the phone move on phones of their own, and bots as the server moves
 * them. Every screen on the way is checked for what it is allowed to show.
 */
function playThrough(t: Table, held: PlayerId[], botMove: (game: Game) => { by: PlayerId; command: Command } | null): Played {
  const phone = new Phone(t, held, held[0] as PlayerId);
  const played: Played = { handovers: 0, guesses: 0, scores: 0, tables: 0 };
  /** Who tapped "I'm …" since the phone last showed anything but their own screen. */
  let tapped: PlayerId | null = null;

  for (let guard = 0; guard < 4000; guard++) {
    for (let move = botMove(t.game); move !== null; move = botMove(t.game)) t.do(move.by, move.command);
    if (t.game.status === 'finished') {
      expect(['open', 'solo']).toContain(phone.screen().kind);
      return played;
    }

    const turn = phone.screen();
    const view = phone.view();
    const play = view.play;
    if (play === null) throw new Error('no play');
    const up = actingNow(view);

    switch (turn.kind) {
      case 'handover': {
        // Nothing of the game is drawn. It asks for someone this phone holds, whom the game is waiting on.
        tapped = null;
        expect(held).toContain(turn.to);
        expect(up).toContain(turn.to);
        for (const other of turn.others) expect(up).toContain(other);
        played.handovers++;
        // Sometimes one of the others takes it first.
        const taker = turn.others.length > 0 && guard % 2 === 1 ? (turn.others[0] as PlayerId) : turn.to;
        tapped = taker;
        phone.iAm(taker);
        break;
      }
      case 'play': {
        // A player's own screen: only ever the player who just said "I'm …", and it is their view.
        expect(turn.player).toBe(tapped);
        expect(view.you?.id).toBe(turn.player);
        expect(up).toContain(turn.player);
        phone.act(tap(view));
        break;
      }
      case 'shared': {
        tapped = null;
        // Someone on this phone whom the game is waiting on.
        expect(up).toContain(turn.as);
        expect(held).toContain(turn.as);
        expect(view.you?.id).toBe(turn.as);
        const shown = sharedView(view).play;
        if (shown === null) throw new Error('no play');
        if (play.round.phase === 'scored') {
          // The whole round is face up by now: the table screen, with "Next round" for whoever
          // holds the phone. Nothing of the player's own is drawn, and nobody is called "you".
          expect(shown).toEqual(tableView(view).play);
          expect(shown.you.role).toBe('spectator');
          expect(sharedView(view).you).toEqual({ id: THE_PHONE, isHost: true });
          played.scores++;
          phone.act({ type: 'nextRound' });
          break;
        }
        if (play.mode === 'h2h' || shown.mode === 'h2h') throw new Error('no shared guess in Head to Head');
        expect(play.round.phase).toBe('guess');
        // Never the Judge, always someone guessing.
        expect(turn.as).not.toBe(play.round.judgePlayer);
        expect(shown.you.role).toBe('player');
        expect(shown.you.hand).toEqual([]);
        expect(shown.you.picks).toBeNull();
        expect(shown.you.canDoubleDown).toBe(false);
        expect(shown.round.owners).toEqual({});
        expect(shown.round.judgeOrder).toBeNull();
        played.guesses++;
        phone.act({ type: 'submitGuess' });
        break;
      }
      case 'table': {
        tapped = null;
        // Nobody on this phone is up, and what is drawn is what a spectator is sent.
        expect(up.some((id) => held.includes(id))).toBe(false);
        expect(tableView(view).play).toEqual(t.view(null).play);
        played.tables++;
        const other = up.find((id) => !held.includes(id));
        if (other === undefined) throw new Error('the game is waiting on nobody');
        t.do(other, tap(t.view(other)));
        break;
      }
      default:
        throw new Error(`a shared phone in play showed "${turn.kind}"`);
    }
  }
  throw new Error('the game never ended');
}

describe('whole games on a shared phone', () => {
  const noBots = (): null => null;

  for (const players of [2, 3, 5, 8]) {
    it(`plays ${players} players on one phone to the end, with a handover before every private screen`, () => {
      const t = started(70 + players, { players, first: 'p2' });
      const held = Array.from({ length: players }, (_, i) => `p${i + 1}`);
      const played = playThrough(t, held, noBots);
      expect(t.game.status).toBe('finished');
      expect(played.handovers).toBeGreaterThan(players);
      // With everyone on the phone, it is never waiting on anyone else.
      expect(played.tables).toBe(0);
      if (players > 2) expect(played.guesses).toBeGreaterThan(0);
      // Every round's scores came up on the phone, and someone on it moved the game on.
      expect(played.scores).toBeGreaterThanOrEqual(players === 2 ? 8 : players);
    });
  }

  it('plays a mixed game: two share a phone, two have their own', () => {
    const t = started(80, { players: 4, first: 'p3' });
    const played = playThrough(t, ['p1', 'p4'], noBots);
    expect(t.game.status).toBe('finished');
    expect(played.handovers).toBeGreaterThan(4);
    expect(played.tables).toBeGreaterThan(4);
    expect(played.guesses).toBeGreaterThan(0);
  });

  it('plays with two on the phone and bots in the other seats', () => {
    const t = started(82, { players: 2, bots: 3, first: 'p2' });
    const dice = seeded(5);
    const played = playThrough(t, ['p1', 'p2'], (game) => nextBotMove(game, dice));
    expect(t.game.status).toBe('finished');
    expect(played.handovers).toBeGreaterThan(4);
    expect(played.guesses).toBeGreaterThan(0);
  });

  it('plays a mixed Team Play game, with teammates on and off the shared phone', () => {
    const t = started(81, { players: 9, first: 'p5' });
    const played = playThrough(t, ['p1', 'p2', 'p6'], noBots);
    expect(t.game.status).toBe('finished');
    expect(played.handovers).toBeGreaterThan(3);
    expect(played.tables).toBeGreaterThan(3);
  });
});
