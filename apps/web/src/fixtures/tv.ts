// Views for the dev gallery's TV screens, and a few phone screens that show who is away.
//
// Nothing here is written out again: each one takes a view from the main fixtures (index.ts)
// by its key and changes only what the screen is about. The TV page always gets the
// spectator's view, so `asSpectator` takes away everything the server would never send to a
// device that isn't a player.

import type { GameView, GuessMove, H2HRoundView, PlayerId, StandardRoundView } from '@dykm/engine';
import type { ConnState } from '../net/useGameSocket';
import { FIXTURES } from './index';

function source(key: string): GameView {
  const fixture = FIXTURES.find((f) => f.key === key);
  if (!fixture) throw new Error(`No fixture called "${key}".`);
  return fixture.view;
}

// ---------------------------------------------------------------------------
// The spectator's view of a game
// ---------------------------------------------------------------------------

function spectatorRound(round: StandardRoundView): StandardRoundView {
  const scored = round.phase === 'scored';
  return {
    ...round,
    lensOptions: [],
    judgeOrder: scored ? round.judgeOrder : null,
    owners: scored ? round.owners : {},
    guessMove: round.phase === 'guess' ? round.guessMove : null,
  };
}

function spectatorH2HRound(round: H2HRoundView): H2HRoundView {
  return { ...round, lensOptions: [], judgeOrder: round.phase === 'scored' ? round.judgeOrder : null };
}

/**
 * What a device that isn't a player is sent for the same game: nobody's hand or picks, no
 * Lens options, who played which card only once the round is scored, and the Judge's order
 * only as far as the Judge has shown it. It follows `viewFor` in the engine, with no viewer.
 */
export function asSpectator(view: GameView): GameView {
  const play = view.play;
  if (play === null) return { ...view, you: null };
  if (play.mode === 'h2h') {
    return {
      ...view,
      you: null,
      play: {
        ...play,
        round: spectatorH2HRound(play.round),
        history: play.history.map(spectatorH2HRound),
        you: { role: 'spectator' },
      },
    };
  }
  return {
    ...view,
    you: null,
    play: {
      ...play,
      round: spectatorRound(play.round),
      history: play.history.map(spectatorRound),
      you: { role: 'spectator', seat: null, hand: [], picks: null, canMulligan: false, canDoubleDown: false },
    },
  };
}

// ---------------------------------------------------------------------------
// Small changes to a view
// ---------------------------------------------------------------------------

/** The same view with these players' phones away, and everyone else's here. */
export function withAway(view: GameView, away: PlayerId[]): GameView {
  return { ...view, players: view.players.map((player) => ({ ...player, connected: !away.includes(player.id) })) };
}

/** The same lobby with more people in it, up to `count`: the first of them with a long name, and every fifth away. */
function withCrowd(view: GameView, count: number): GameView {
  const names = ['Bartholomew the Third', 'Ines', 'Jo', 'Kofi', 'Lena', 'Mateo', 'Nour', 'Otis', 'Priya', 'Quinn', 'Rosa', 'Sam'];
  const extra = names.slice(0, Math.max(0, count - view.players.length)).map((name, index) => ({
    id: `p-extra-${index + 1}`,
    name,
    connected: index % 5 !== 4,
  }));
  return { ...view, players: [...view.players, ...extra] };
}

/** A Standard view with the last move in the table's guess filled in. */
function withMove(view: GameView, move: GuessMove): GameView {
  const play = view.play;
  if (play === null || play.mode === 'h2h') return view;
  return { ...view, play: { ...play, round: { ...play.round, guessMove: move } } };
}

// ---------------------------------------------------------------------------
// The TV screens
// ---------------------------------------------------------------------------

export interface TvFixture {
  key: string;
  name: string;
  view: GameView;
  conn?: ConnState;
}

const tv = (key: string, name: string, from: string, change: (view: GameView) => GameView = (view) => view): TvFixture => ({
  key,
  name,
  view: change(asSpectator(source(from))),
});

/** Ben has just moved a card of the table's guess. */
const benMoved = (view: GameView): GameView => {
  const guess = view.play !== null && view.play.mode !== 'h2h' ? view.play.round.guess : null;
  return withMove(view, { by: 'p-ben', card: guess?.[1] ?? 0 });
};

export const TV_FIXTURES: TvFixture[] = [
  tv('tv-lobby-empty', 'Lobby: nobody here yet', 'join-empty'),
  tv('tv-lobby', 'Lobby: four in, one away', 'lobby-host-blocked'),
  tv('tv-lobby-team', 'Lobby: Team Play', 'lobby-team-guest'),
  tv('tv-lobby-crowd', 'Lobby: a crowd of 18, in two columns', 'lobby-team-guest', (view) => withCrowd(view, 18)),

  tv('tv-flip', 'Flip', 'std-flip-player'),
  tv('tv-flip-away', 'Flip: the Judge’s phone is away', 'std-flip-player', (view) => withAway(view, ['p-ana'])),
  tv('tv-lens', 'Lens (Loathe It)', 'std-lens-player'),
  tv('tv-pick', 'Pick: two still picking, one of them away', 'std-pick-player', (view) => withAway(view, ['p-cleo'])),
  tv('tv-pick-casual', 'Pick: playing it casual (no Lens)', 'std-casual-pick'),
  tv('tv-lock', 'Lock in: the cards are face up', 'std-lock-player'),
  tv('tv-lock-loathe', 'Lock in: a Loathe It round, a Double Down played', 'std-lock-judge-loathe'),
  tv('tv-guess', 'The table’s guess: nobody has moved yet, the timer running', 'std-guess-player'),
  tv('tv-guess-moved', 'The table’s guess: “Ben moved …”', 'std-guess-player', benMoved),
  tv('tv-guess-last', 'The table’s guess: the last 10 seconds', 'std-guess-last'),
  tv('tv-guess-times-up', 'The table’s guess: time’s up', 'std-guess-times-up'),
  tv('tv-guess-no-timer', 'The table’s guess: a game with the timer off', 'std-guess-no-timer'),
  { ...tv('tv-guess-reconnecting', 'The table’s guess: the TV is reconnecting', 'std-guess-player', benMoved), conn: 'reconnecting' },
  tv('tv-reveal-none', 'Reveal: nothing shown yet', 'std-reveal-judge'),
  tv('tv-reveal-some', 'Reveal: three cards shown', 'std-reveal-player'),
  tv('tv-scored', 'Scored: the round’s points', 'std-scored-player'),

  tv('tv-tie-flip', 'Tiebreak: flip', 'tie-flip-judge'),
  tv('tv-tie-pick', 'Tiebreak: the tied players pick', 'tie-pick-out'),
  tv('tv-tie-reveal', 'Tiebreak: the Reveal (no table’s guess)', 'tie-reveal'),
  tv('tv-tie-scored', 'Tiebreak: settled', 'tie-scored'),
  tv('tv-end', 'The end: a winner, and the highlights', 'end-winner'),
  tv('tv-end-shared', 'The end: everyone shares the win', 'end-shared'),
  tv('tv-end-tiebreak', 'The end: settled by the tiebreak', 'end-tiebreak'),

  tv('tv-team-pick', 'Team Play: pick', 'team-pick'),
  tv('tv-team-guess', 'Team Play: the table’s guess, two phones away', 'team-guess-player', (view) =>
    withAway(view, ['p-fay', 'p-dev']),
  ),
  tv('tv-team-scored', 'Team Play: scored', 'team-scored'),
  tv('tv-team-end', 'Team Play: the end', 'team-end'),

  tv('tv-h2h-lens', 'Head to Head: Lens', 'h2h-lens-guesser'),
  tv('tv-h2h-lock', 'Head to Head: lock in', 'h2h-lock-guesser'),
  tv('tv-h2h-guess', 'Head to Head: the guess, the Guesser’s phone away', 'h2h-guess-judge', (view) => withAway(view, ['p-ben'])),
  tv('tv-h2h-second', 'Head to Head: the count, and a second guess', 'h2h-second-judge'),
  tv('tv-h2h-reveal', 'Head to Head: the second count', 'h2h-reveal-judge'),
  tv('tv-h2h-perfect', 'Head to Head: a perfect first guess', 'h2h-reveal-perfect'),
  tv('tv-h2h-scored', 'Head to Head: scored, Together', 'h2h-scored-together'),
  tv('tv-h2h-scored-versus', 'Head to Head: scored, Versus', 'h2h-scored-versus'),
  tv('tv-h2h-extra', 'Head to Head: an extra round, scored', 'h2h-extra-scored'),
  tv('tv-h2h-end-together', 'Head to Head: the verdict', 'h2h-end-together'),
  tv('tv-h2h-end-versus', 'Head to Head: a winner', 'h2h-end-versus'),
];

// ---------------------------------------------------------------------------
// Phone screens where the person everyone is waiting on has dropped off
// ---------------------------------------------------------------------------

export interface AwayFixture {
  key: string;
  name: string;
  view: GameView;
  scoresOpen?: boolean;
}

const away = (key: string, name: string, from: string, who: PlayerId[], scoresOpen = false): AwayFixture => ({
  key,
  name,
  view: withAway(source(from), who),
  scoresOpen,
});

export const AWAY_FIXTURES: AwayFixture[] = [
  away('away-flip', 'Flip: the Judge’s phone is away', 'std-flip-player', ['p-ana']),
  away('away-pick', 'Pick: your cards are in, two phones away', 'std-pick-done', ['p-cleo', 'p-dev']),
  away('away-pick-judge', 'Pick: the Judge waits, one phone away', 'std-pick-judge', ['p-dev']),
  away('away-guess-judge', 'The table’s guess: the Judge watches, two phones away', 'std-guess-judge', ['p-ben', 'p-dev']),
  away('away-reveal', 'Reveal: the Judge’s phone is away', 'std-reveal-player', ['p-ana']),
  away('away-scored', 'Scored: waiting on the Judge, who is away', 'std-scored-player', ['p-ana']),
  away('away-scores', 'Scores panel open: Here, Away, and whose move it is', 'std-pick-done', ['p-cleo'], true),
  away('away-team', 'Team Play: the table’s guess, teammates away', 'team-guess-out', ['p-fay', 'p-dev']),
  away('away-h2h', 'Head to Head: the Judge waits, the Guesser away', 'h2h-guess-judge', ['p-ben']),
];
