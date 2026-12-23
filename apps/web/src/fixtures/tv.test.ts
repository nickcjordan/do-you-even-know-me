import { actingNow } from '@dykm/engine';
import type { GameView } from '@dykm/engine';
import { describe, expect, it } from 'vitest';
import { awayNow } from '../game/presence';
import { TestGame } from '../game/testGame';
import { FIXTURES } from './index';
import { AWAY_FIXTURES, TV_FIXTURES, asSpectator, withAway } from './tv';

describe('asSpectator', () => {
  it('gives what the server sends a device that isn’t a player', () => {
    // The same game, seen by the Judge and by nobody, at each step of a round.
    const t = new TestGame(4);
    const check = () => expect(asSpectator(t.view('p1'))).toEqual(t.view(null));

    check(); // flip
    t.do('p1', { type: 'flip' });
    check(); // lens: the Judge has the options, a spectator doesn't
    t.do('p1', { type: 'chooseLens', lens: t.standard().round.lensOptions[0] ?? 0 });
    check(); // pick
    t.allPick();
    check(); // lock
    t.lock();
    check(); // guess: the Judge has their own order, a spectator doesn't
    const guess = t.standard().round.guess ?? [];
    t.do('p2', { type: 'setGuess', order: [...guess.slice(1), guess[0] ?? 0], moved: guess[0] });
    check(); // guess, with the last move
    t.do('p2', { type: 'submitGuess' });
    check(); // reveal
    t.do('p1', { type: 'reveal', all: false });
    check(); // reveal, one card shown
    t.do('p1', { type: 'reveal', all: true });
    check(); // scored: nothing is secret any more
  });

  it('takes a player’s own cards away too', () => {
    const t = new TestGame(4);
    t.toPick();
    t.pick(1);
    expect(asSpectator(t.view('p2'))).toEqual(t.view(null));
    t.allPick();
    expect(asSpectator(t.view('p2'))).toEqual(t.view(null));
  });

  it('does the same for Head to Head', () => {
    const t = new TestGame(2);
    const judge = t.judge;
    const check = () => expect(asSpectator(t.view(judge))).toEqual(t.view(null));
    check(); // lens
    t.do(judge, { type: 'chooseLens', lens: t.h2h().round.lensOptions[0] ?? 0 });
    check(); // lock
    t.do(judge, { type: 'lock', order: t.h2h().round.cards });
    check(); // guess: the Judge has their own order
  });
});

describe('the TV fixtures', () => {
  const views = TV_FIXTURES.map((fixture) => fixture.view);

  it('have keys of their own', () => {
    const keys = [...FIXTURES, ...TV_FIXTURES, ...AWAY_FIXTURES].map((fixture) => fixture.key);
    expect(new Set(keys).size).toBe(keys.length);
  });

  it('are all the spectator’s view: nobody’s hand, picks, Lens options, or unshown order', () => {
    for (const { key, view } of TV_FIXTURES) {
      expect(view.you, key).toBeNull();
      const play = view.play;
      if (play === null) continue;
      expect(play.you.role, key).toBe('spectator');
      expect(play.round.lensOptions, key).toEqual([]);
      if (play.round.phase !== 'scored') expect(play.round.judgeOrder, key).toBeNull();
      if (play.mode === 'h2h') continue;
      expect(play.you, key).toEqual({ role: 'spectator', seat: null, hand: [], picks: null, canMulligan: false, canDoubleDown: false });
      if (play.round.phase !== 'scored') expect(play.round.owners, key).toEqual({});
    }
  });

  it('cover the lobby, every phase of every mode, and the end', () => {
    const seen = new Set(
      views.map((view) => {
        if (view.status === 'lobby') return 'lobby';
        const play = view.play;
        if (play === null) return 'none';
        return `${play.mode}:${view.status === 'finished' ? 'finished' : play.round.phase}`;
      }),
    );
    const standardPhases = ['flip', 'lens', 'pick', 'lock', 'guess', 'reveal', 'scored', 'finished'];
    const want = [
      'lobby',
      ...standardPhases.map((phase) => `standard:${phase}`),
      ...['pick', 'guess', 'scored', 'finished'].map((phase) => `team:${phase}`),
      ...['lens', 'lock', 'guess', 'second', 'reveal', 'scored', 'finished'].map((phase) => `h2h:${phase}`),
    ];
    expect(want.filter((state) => !seen.has(state))).toEqual([]);
  });

  it('include the table’s guess with a last move, a Reveal part-way, a tiebreak, and both Head to Head endings', () => {
    const standard = (view: GameView) => (view.play !== null && view.play.mode !== 'h2h' ? view.play : null);
    expect(views.some((view) => standard(view)?.round.guessMove)).toBe(true);
    expect(
      views.some((view) => {
        const shown = standard(view)?.round.revealedOrder ?? [];
        return view.play?.round.phase === 'reveal' && shown.some((card) => card !== null) && shown.some((card) => card === null);
      }),
    ).toBe(true);
    expect(views.some((view) => standard(view)?.round.tiebreak)).toBe(true);
    const results = views.map((view) => (view.play?.mode === 'h2h' ? view.play.result?.scoring : undefined));
    expect(results).toContain('together');
    expect(results).toContain('versus');
  });

  it('include someone the game is waiting on whose phone is away', () => {
    const waitingOnAway = (view: GameView) => {
      const acting = actingNow(view);
      return view.players.some((player) => acting.includes(player.id) && !player.connected);
    };
    expect(views.filter(waitingOnAway).length).toBeGreaterThanOrEqual(3);
  });
});

describe('the away fixtures', () => {
  it('each have someone the game is waiting on, other than the viewer, whose phone is away', () => {
    for (const { key, view } of AWAY_FIXTURES) expect(awayNow(view).length, key).toBeGreaterThan(0);
  });

  it('withAway marks just those players away', () => {
    const view = withAway(new TestGame(3).view('p1'), ['p2']);
    expect(view.players.map((player) => player.connected)).toEqual([true, false, true]);
  });
});
