import type { PlayerId } from '@dykm/engine';
import { describe, expect, it } from 'vitest';
import { BUZZ_MS, CHIME, CHIME_PEAK, SOUND_KEY, moveState, shouldCue, soundFromStored, soundToStored } from './moveCue';
import type { MoveState } from './moveCue';
import { TestGame } from './testGame';

const waiting = (who: PlayerId | null): MoveState => ({ who, yours: false });
const up = (who: PlayerId): MoveState => ({ who, yours: true });

describe('shouldCue', () => {
  it('cues when the move becomes yours while the page is open', () => {
    expect(shouldCue(waiting('ana'), up('ana'))).toBe(true);
  });

  it('stays quiet on the first look, even when it is already your move', () => {
    expect(shouldCue(null, up('ana'))).toBe(false);
    expect(shouldCue(null, waiting('ana'))).toBe(false);
  });

  it('stays quiet while the move stays yours', () => {
    expect(shouldCue(up('ana'), up('ana'))).toBe(false);
  });

  it('stays quiet when your move ends, and while you wait', () => {
    expect(shouldCue(up('ana'), waiting('ana'))).toBe(false);
    expect(shouldCue(waiting('ana'), waiting('ana'))).toBe(false);
  });

  it('never cues a device that is only watching', () => {
    expect(shouldCue(waiting(null), waiting(null))).toBe(false);
  });

  it('stays quiet when the device has just become someone, then cues that player as usual', () => {
    // "That's me", tapped while the game is waiting on that very player.
    expect(shouldCue(waiting(null), up('ana'))).toBe(false);
    expect(shouldCue(up('ana'), waiting('ana'))).toBe(false);
    expect(shouldCue(waiting('ana'), up('ana'))).toBe(true);
  });

  it('stays quiet when the device changes hands on someone else’s move', () => {
    expect(shouldCue(waiting('ana'), up('ben'))).toBe(false);
  });
});

describe('the cue through a real round', () => {
  /** Every look one phone gets, in order, and which of them cued. */
  function watch(t: TestGame, viewer: PlayerId | null) {
    let before: MoveState | null = null;
    const cues: string[] = [];
    return {
      cues,
      look(label: string) {
        const now = moveState(t.view(viewer));
        if (shouldCue(before, now)) cues.push(label);
        before = now;
      },
    };
  }

  it('cues a player to pick and to guess, and the Judge to lock in and to move on', () => {
    const t = new TestGame(4);
    const judge = watch(t, 'p1');
    const player = watch(t, 'p2');
    const tv = watch(t, null);
    const everyone = [judge, player, tv];
    const look = (label: string) => everyone.forEach((phone) => phone.look(label));

    look('start'); // the Judge's page opens on their move: no cue
    t.do('p1', { type: 'flip' });
    look('flipped'); // still the Judge's move (the Lens)
    t.do('p1', { type: 'chooseLens', lens: t.standard().round.lensOptions[0] ?? 0 });
    look('lens chosen'); // now the players pick
    t.pick(1);
    look('p2 picked');
    t.pick(2);
    look('p3 picked');
    t.pick(3);
    look('all picked'); // the Judge orders the row
    t.lock();
    look('locked'); // the table guesses
    t.do('p3', { type: 'submitGuess' });
    look('guess locked'); // the Judge reveals
    t.do('p1', { type: 'reveal', all: true });
    look('revealed'); // scored: still the Judge's move (next round)

    expect(player.cues).toEqual(['lens chosen', 'locked']);
    expect(judge.cues).toEqual(['all picked', 'guess locked']);
    expect(tv.cues).toEqual([]);
  });

  /** Three players, round 2: p2 is the Judge, p1 is still the host, and the guess is locked. */
  function secondRoundAtReveal(): TestGame {
    const t = new TestGame(3);
    t.toPick();
    t.allPick();
    t.lock();
    t.do('p3', { type: 'submitGuess' });
    t.do('p1', { type: 'reveal', all: true });
    t.do('p1', { type: 'nextRound' });
    expect(t.judge).toBe('p2');
    t.toPick();
    t.allPick();
    t.lock();
    t.do('p3', { type: 'submitGuess' });
    return t;
  }

  it('leaves the host alone at the scores while the Judge is here to tap "Next round"', () => {
    const t = secondRoundAtReveal();
    const host = watch(t, 'p1');
    const judge = watch(t, 'p2');
    host.look('reveal'); // first look
    judge.look('reveal');
    t.do('p2', { type: 'reveal', all: true });
    host.look('scored');
    judge.look('scored');
    // The host may move the round on, but it is the Judge's tap: only a stuck round cues the host.
    expect(host.cues).toEqual([]);
    expect(judge.cues).toEqual([]); // the Judge's move runs on from the reveal
    expect(moveState(t.view('p2')).yours).toBe(true);
  });

  it('cues the host at the scores when the Judge’s phone is away', () => {
    const t = secondRoundAtReveal();
    const host = watch(t, 'p1');
    host.look('reveal'); // first look
    t.do('p2', { type: 'reveal', all: true });
    t.away.add('p2');
    host.look('scored');
    expect(host.cues).toEqual(['scored']);
  });

  it('counts the scores as the host’s move when the Judge is a bot', () => {
    const t = secondRoundAtReveal();
    t.do('p2', { type: 'reveal', all: true });
    const view = t.view('p1');
    expect(moveState(view).yours).toBe(false);
    // The same moment with a bot in the Judge's chair: a bot never taps "Next round".
    const withBotJudge = { ...view, players: view.players.map((player) => (player.id === 'p2' ? { ...player, bot: true } : player)) };
    expect(moveState(withBotJudge).yours).toBe(true);
  });
});

describe('the sound setting', () => {
  it('is kept under dykm:sound', () => {
    expect(SOUND_KEY).toBe('dykm:sound');
  });

  it('is on until someone turns it off', () => {
    expect(soundFromStored(null)).toBe(true);
    expect(soundFromStored('on')).toBe(true);
    expect(soundFromStored('off')).toBe(false);
    // Anything unexpected reads as the default.
    expect(soundFromStored('')).toBe(true);
    expect(soundFromStored('false')).toBe(true);
  });

  it('reads back what it wrote', () => {
    expect(soundFromStored(soundToStored(true))).toBe(true);
    expect(soundFromStored(soundToStored(false))).toBe(false);
  });
});

describe('the chime and the buzz', () => {
  it('is two notes, the second higher and starting before the first has died away', () => {
    expect(CHIME).toHaveLength(2);
    const [first, second] = CHIME;
    if (!first || !second) throw new Error('two notes');
    expect(second.hz).toBeGreaterThan(first.hz);
    expect(second.at).toBeGreaterThan(first.at);
    expect(second.at).toBeLessThan(first.at + first.rings);
  });

  it('is short and soft', () => {
    const ends = Math.max(...CHIME.map((note) => note.at + note.rings));
    expect(ends).toBeLessThan(1);
    expect(CHIME_PEAK).toBeGreaterThan(0);
    expect(CHIME_PEAK).toBeLessThanOrEqual(0.2);
  });

  it('buzzes twice, briefly', () => {
    expect(BUZZ_MS).toHaveLength(3);
    expect(BUZZ_MS.reduce((sum, ms) => sum + ms, 0)).toBeLessThan(400);
  });
});
