// Who the game is waiting on. Worked out from a view, and only from the parts of it that every
// device gets, so each phone, a spectator and the server all reach the same answer.

import type { GameView, PlayerId, SeatIndex } from './types.js';

function unique(ids: readonly (PlayerId | null)[]): PlayerId[] {
  return [...new Set(ids.filter((id): id is PlayerId => id !== null))];
}

/**
 * The players who have a move to make right now, in no particular order. Empty in the lobby and
 * once the game is over. Plays nobody has to make (Double Down, Mulligan) don't count: the game
 * never waits on them.
 */
export function actingNow(view: GameView): PlayerId[] {
  if (view.status !== 'playing' || view.play === null) return [];

  if (view.play.mode === 'h2h') {
    const round = view.play.round;
    switch (round.phase) {
      case 'lens':
      case 'lock':
      case 'reveal':
        return [round.judge];
      case 'guess':
      case 'second':
        return [round.guesser];
      case 'scored':
        // Either of them may move the game on.
        return unique([round.judge, view.hostId]);
    }
  }

  const play = view.play;
  const round = play.round;
  const membersOf = (seats: readonly SeatIndex[]): PlayerId[] =>
    unique(seats.flatMap((seat) => play.seats[seat]?.members ?? []));

  switch (round.phase) {
    case 'flip':
    case 'lens':
    case 'lock':
    case 'reveal':
      return [round.judgePlayer];
    case 'pick':
      // In Team Play any teammate may pick for the team, so the whole team is "up".
      return membersOf(round.playingSeats.filter((seat) => !round.pickedSeats.includes(seat)));
    case 'guess':
      return membersOf(round.playingSeats);
    case 'scored':
      return unique([round.judgePlayer, view.hostId]);
  }
}

/** True when the viewer is one of the players the game is waiting on. */
export function isYourMove(view: GameView): boolean {
  return view.you !== null && actingNow(view).includes(view.you.id);
}
