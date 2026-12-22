import { describe, expect, it } from 'vitest';
import { viewFor } from './index.js';
import type { CardId, Game, StandardPlay, StandardPlayView } from './index.js';
import { Table, playOut } from './test-helpers.js';

const nobody = new Set<string>();

function stdView(game: Game, viewer: string | null): StandardPlayView {
  const play = viewFor(game, viewer, nobody).play;
  if (play === null || play.mode === 'h2h') throw new Error('not a Team Play view');
  return play;
}

const SITTING_OUT = "Your teammate is the Judge, so you're sitting out this round.";

describe('Team Play with 8 players', () => {
  function start(seed: number): Table {
    const t = new Table(seed);
    t.seat(8);
    // Teams fill evenly as people join: p1+p5, p2+p6, p3+p7, p4+p8.
    t.do('p1', { type: 'setFirstJudge', playerId: 'p6' });
    t.do('p1', { type: 'start' });
    return t;
  }

  it('seats 4 teams that share a hand, with the first Judge at the front of their team', () => {
    const t = start(31);
    expect(t.std.mode).toBe('team');
    expect(t.std.seats.map((seat) => seat.name)).toEqual(['Team 1', 'Team 2', 'Team 3', 'Team 4']);
    expect(t.std.seats.map((seat) => seat.members)).toEqual([
      ['p1', 'p5'],
      ['p6', 'p2'],
      ['p3', 'p7'],
      ['p4', 'p8'],
    ]);
    // One hand of 6 per team, and it plays exactly like a 4-player game: 8 rounds, 2 cards a team.
    expect(t.std.seats.every((seat) => seat.hand.length === 6)).toBe(true);
    expect(t.std.deck).toHaveLength(300 - 24);
    expect(t.std.judgeOrder).toEqual([1, 2, 3, 0, 1, 2, 3, 0]);
    expect(t.std.round).toMatchObject({ judgeSeat: 1, judgePlayer: 'p6', playingSeats: [2, 3, 0], cardsEach: 2 });
    expect(stdView(t.game, 'p1').totalRounds).toBe(8);
  });

  it('has one Judge at a time, and the rest of that team sit out the whole round', () => {
    const t = start(32);
    expect(stdView(t.game, 'p6').you).toMatchObject({ role: 'judge', seat: 1 });
    expect(stdView(t.game, 'p2').you).toMatchObject({ role: 'sittingOut', seat: 1 });
    expect(stdView(t.game, 'p1').you).toMatchObject({ role: 'player', seat: 0 });
    expect(stdView(t.game, 'p5').you).toMatchObject({ role: 'player', seat: 0 });
    expect(stdView(t.game, null).you).toMatchObject({ role: 'spectator', seat: null, hand: [] });

    // The Judge's teammate can't stand in for the Judge.
    expect(t.refuse('p2', { type: 'flip' })).toBe('Only the Judge can do that.');
    t.do('p6', { type: 'flip' });
    expect(t.refuse('p2', { type: 'chooseLens', lens: t.std.round.lensOptions[0] as number })).toBe('Only the Judge can do that.');
    t.do('p6', { type: 'chooseLens', lens: t.std.round.lensOptions[0] as number });

    expect(t.refuse('p2', { type: 'pick', cards: t.hand(1).slice(0, 2) })).toBe(SITTING_OUT);
    expect(t.refuse('p2', { type: 'mulligan' })).toBe(SITTING_OUT);
    expect(t.refuse('p6', { type: 'pick', cards: t.hand(1).slice(0, 2) })).toBe("The Judge doesn't play cards this round.");
    t.allPick();
    expect(t.std.round.row).toHaveLength(6);

    expect(t.refuse('p2', { type: 'doubleDown' })).toBe(SITTING_OUT);
    expect(t.refuse('p2', { type: 'lock', order: t.std.round.row as CardId[] })).toBe('Only the Judge can do that.');
    t.do('p6', { type: 'lock', order: t.std.round.row as CardId[] });
    const guess = (t.std.round.row as CardId[]).slice().reverse();
    expect(t.refuse('p2', { type: 'setGuess', order: guess })).toBe(SITTING_OUT);
    expect(t.refuse('p2', { type: 'submitGuess' })).toBe(SITTING_OUT);
    expect(t.refuse('p6', { type: 'setGuess', order: guess })).toBe("The Judge sits out the table's guess.");
    t.do('p7', { type: 'setGuess', order: guess });
    t.do('p8', { type: 'submitGuess' });
    expect(t.refuse('p2', { type: 'reveal', all: true })).toBe('Only the Judge can do that.');
    t.do('p6', { type: 'reveal', all: true });

    // The Judge's team scores nothing on its own turn.
    expect(t.std.round.scores?.map((s) => s.seat)).toEqual([2, 3, 0]);
    expect(t.std.seats[1]?.score).toBe(0);
    expect(t.refuse('p2', { type: 'nextRound' })).toBe('Only the Judge or the host can start the next round.');
    t.do('p6', { type: 'nextRound' });
    expect(t.std.round).toMatchObject({ index: 1, judgeSeat: 2, judgePlayer: 'p3', playingSeats: [3, 0, 1] });
    // Now p2 and p6 play, and p7 sits out.
    expect(stdView(t.game, 'p2').you.role).toBe('player');
    expect(stdView(t.game, 'p7').you.role).toBe('sittingOut');
  });

  it('shares one hand, one set of picks, and one set of power tokens per team', () => {
    const t = start(33);
    t.toPick();
    // Teammates see the same hand. Other teams don't.
    const hand = t.hand(0).slice();
    expect(stdView(t.game, 'p1').you.hand).toEqual(hand);
    expect(stdView(t.game, 'p5').you.hand).toEqual(hand);
    expect(stdView(t.game, 'p3').you.hand).toEqual(t.hand(2));
    expect(stdView(t.game, 'p3').you.hand.some((card) => hand.includes(card))).toBe(false);

    // Either teammate can use the team's Mulligan, once.
    t.do('p5', { type: 'mulligan' });
    expect(t.refuse('p1', { type: 'mulligan' })).toBe('Your Mulligan is already used.');
    expect(stdView(t.game, 'p1').you.canMulligan).toBe(false);
    expect(stdView(t.game, 'p1').you.hand).toEqual(t.hand(0));
    expect(stdView(t.game, 'p3').you.canMulligan).toBe(true);

    // Either teammate can put in the team's cards, and both see them.
    const picks = t.hand(0).slice(1, 3);
    t.do('p5', { type: 'pick', cards: picks });
    expect(t.refuse('p1', { type: 'pick', cards: t.hand(0).slice(0, 2) })).toBe('Your cards are already in.');
    expect(stdView(t.game, 'p1').you.picks).toEqual(picks);
    expect(stdView(t.game, 'p5').you.picks).toEqual(picks);
    expect(stdView(t.game, 'p1').round.owners).toEqual({ [picks[0] as number]: 0, [picks[1] as number]: 0 });
    expect(stdView(t.game, 'p3').you.picks).toBeNull();
    expect(stdView(t.game, 'p3').round.owners).toEqual({});
    expect(stdView(t.game, 'p3').round.pickedSeats).toEqual([0]);
    t.allPick();

    // One Double Down per team, for the whole game.
    t.do('p1', { type: 'doubleDown' });
    expect(t.refuse('p5', { type: 'doubleDown' })).toBe('Your Double Down is already used.');
    expect(stdView(t.game, 'p5').you.canDoubleDown).toBe(false);
    expect(t.std.round.doubleDowns).toEqual([0]);
  });

  it('plays 8 rounds with rows of 6, each team judging twice with a different teammate', () => {
    const t = start(34);
    const judges: Record<number, string[]> = { 0: [], 1: [], 2: [], 3: [] };
    let lastIndex = -1;
    playOut(t, (game) => {
      const play = game.play as StandardPlay;
      const round = play.round;
      if (round.tiebreak) return;
      expect(round.judgeSeat).toBe((1 + round.index) % 4);
      expect(round.playingSeats).toHaveLength(3);
      expect(round.cardsEach).toBe(2);
      if (round.row !== null) expect(round.row).toHaveLength(6);
      if (round.phase === 'flip') expect(play.seats.map((seat) => seat.hand.length)).toEqual([6, 6, 6, 6]);
      if (round.index !== lastIndex) {
        lastIndex = round.index;
        judges[round.judgeSeat]?.push(round.judgePlayer);
      }
    });
    expect(t.game.status).toBe('finished');
    expect(lastIndex).toBe(7);
    expect(judges).toEqual({ 0: ['p1', 'p5'], 1: ['p6', 'p2'], 2: ['p3', 'p7'], 3: ['p4', 'p8'] });
    expect(t.std.seats.map((seat) => seat.judgeTurns).every((turns) => turns >= 2)).toBe(true);
    expect((t.std.winners ?? []).length).toBeGreaterThan(0);
  });
});

describe('Team Play with 9 players', () => {
  function start(seed: number, first = 'p9'): Table {
    const t = new Table(seed);
    t.seat(9);
    // Uneven teams are fine: p1+p5+p9, p2+p6, p3+p7, p4+p8.
    t.do('p1', { type: 'setFirstJudge', playerId: first });
    t.do('p1', { type: 'start' });
    return t;
  }

  it('lets two teammates sit out when the team of three judges', () => {
    const t = start(41);
    expect(t.std.seats.map((seat) => seat.members)).toEqual([
      ['p9', 'p1', 'p5'],
      ['p2', 'p6'],
      ['p3', 'p7'],
      ['p4', 'p8'],
    ]);
    expect(t.std.round).toMatchObject({ judgeSeat: 0, judgePlayer: 'p9', playingSeats: [1, 2, 3] });
    expect(stdView(t.game, 'p9').you.role).toBe('judge');
    expect(stdView(t.game, 'p1').you.role).toBe('sittingOut');
    expect(stdView(t.game, 'p5').you.role).toBe('sittingOut');
    t.toPick();
    expect(t.refuse('p1', { type: 'pick', cards: t.hand(0).slice(0, 2) })).toBe(SITTING_OUT);
    expect(t.refuse('p5', { type: 'pick', cards: t.hand(0).slice(0, 2) })).toBe(SITTING_OUT);
    t.allPick();
    // Three teams of two play 2 cards each: still a row of 6.
    expect(t.std.round.row).toHaveLength(6);
    t.do('p9', { type: 'lock', order: t.std.round.row as CardId[] });
    expect(t.refuse('p5', { type: 'submitGuess' })).toBe(SITTING_OUT);
    t.do('p6', { type: 'submitGuess' });
    t.do('p9', { type: 'reveal', all: true });
    // The host can move things along even while sitting out.
    t.do('p1', { type: 'nextRound' });
    // On another team's turn, all three play as one seat.
    for (const id of ['p9', 'p1', 'p5']) expect(stdView(t.game, id).you).toMatchObject({ role: 'player', seat: 0 });
  });

  it('plays to the end: 8 rounds, rows of 6, and a different teammate judging each time', () => {
    const t = start(42);
    const judges: Record<number, string[]> = { 0: [], 1: [], 2: [], 3: [] };
    let lastIndex = -1;
    playOut(t, (game) => {
      const play = game.play as StandardPlay;
      const round = play.round;
      const cards = [...play.deck, ...play.discard, ...play.seats.flatMap((s) => s.hand), ...Object.values(round.picks).flat()];
      expect(new Set(cards).size).toBe(300);
      expect(cards).toHaveLength(300);
      if (round.tiebreak) return;
      expect(round.judgeSeat).toBe(round.index % 4);
      expect(play.seats[round.judgeSeat]?.members).toContain(round.judgePlayer);
      if (round.row !== null) expect(round.row).toHaveLength(6);
      if (round.index !== lastIndex) {
        lastIndex = round.index;
        judges[round.judgeSeat]?.push(round.judgePlayer);
      }
    });
    expect(t.game.status).toBe('finished');
    expect(lastIndex).toBe(7);
    // The team of three only judges twice, so its third teammate doesn't get a turn this game.
    expect(judges).toEqual({ 0: ['p9', 'p1'], 1: ['p2', 'p6'], 2: ['p3', 'p7'], 3: ['p4', 'p8'] });
  });

  it('breaks a tie between teams, with the next teammate in line as the Judge', () => {
    const t = start(43);
    for (;;) {
      t.playRound();
      if (t.std.round.index === 7) break;
      t.do('p1', { type: 'nextRound' });
    }
    expect(t.std.round.judgeSeat).toBe(3);
    t.edit((game) => {
      const play = game.play as StandardPlay;
      [1, 25, 25, 5].forEach((score, i) => ((play.seats[i] as { score: number }).score = score));
    });
    t.do('p1', { type: 'nextRound' });
    // Team 1 isn't tied and is next. It has judged twice (p9, then p1), so p5 is up.
    expect(t.std.round).toMatchObject({
      index: 8,
      tiebreak: true,
      judgeSeat: 0,
      judgePlayer: 'p5',
      playingSeats: [1, 2],
      cardsEach: 1,
    });
    expect(stdView(t.game, 'p5').you.role).toBe('judge');
    expect(stdView(t.game, 'p9').you.role).toBe('sittingOut');
    expect(stdView(t.game, 'p4').you.role).toBe('sittingOut');
    expect(stdView(t.game, 'p6').you.role).toBe('player');
    t.toPick();
    expect(t.refuse('p9', { type: 'pick', cards: t.hand(0).slice(0, 1) })).toBe(SITTING_OUT);
    expect(t.refuse('p8', { type: 'pick', cards: t.hand(3).slice(0, 1) })).toBe('Only the tied players play cards in the tiebreak round.');
    const two = t.hand(1)[0] as number;
    const three = t.hand(2)[0] as number;
    t.do('p6', { type: 'pick', cards: [two] });
    t.do('p3', { type: 'pick', cards: [three] });
    t.do('p5', { type: 'lock', order: [three, two] });
    t.do('p5', { type: 'reveal', all: true });
    t.do('p5', { type: 'nextRound' });
    expect(t.game.status).toBe('finished');
    expect(t.std.winners).toEqual([1]);
    expect(t.std.seats.map((seat) => seat.score)).toEqual([1, 25, 25, 5]);
  });
});
