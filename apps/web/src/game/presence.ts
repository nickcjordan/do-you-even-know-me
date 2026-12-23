// Who is away, and who the game is waiting on. Nothing here decides anything: it reads a view
// and puts names to what `actingNow` says.

import { actingNow } from '@dykm/engine';
import type { GameView, PlayerId, PlayerView, StandardPlayView } from '@dykm/engine';
import { listNames, possessive, seatName } from './helpers';

/**
 * Whether a player's phone has dropped off: it has no live connection to the game right now.
 * Every "Away" mark in the app asks here, so there is one place to change what away means.
 * A bot has no phone: the server plays for it, so it is never away.
 */
export function isAway(player: PlayerView): boolean {
  return !player.connected && !player.bot;
}

/** One of the players the game is waiting on. */
export interface Awaited {
  id: PlayerId;
  name: string;
  away: boolean;
  /** This is the person looking at the screen. */
  you: boolean;
}

/** The players the game is waiting on right now, in table order. Empty when it isn't waiting. */
export function waitingOn(view: GameView): Awaited[] {
  const acting = new Set(actingNow(view));
  const up = view.players.filter((player) => acting.has(player.id));
  // A bot moves the moment it can. One still on the list is leaving the step to the people on
  // it (the table's guess, a team's pick), so the people are who the game is waiting on.
  const people = up.filter((player) => !player.bot);
  return (people.length > 0 ? people : up).map((player) => ({
    id: player.id,
    name: player.name,
    away: isAway(player),
    you: player.id === view.you?.id,
  }));
}

/**
 * Of the players the game is waiting on, the ones whose phones are away. The viewer is left
 * out: nobody needs telling that the phone in their own hand is here.
 */
export function awayNow(view: GameView): Awaited[] {
  return waitingOn(view).filter((player) => player.away && !player.you);
}

/** "Dev’s phone is away." or "Cleo’s and Dev’s phones are away." Empty for nobody. */
export function awayLine(names: string[]): string {
  if (names.length === 0) return '';
  const whose = listNames(names.map(possessive));
  return names.length === 1 ? `${whose} phone is away.` : `${whose} phones are away.`;
}

/**
 * The seats that still have to pick, by name, leaving out the viewer's own. In Team Play a
 * seat is a team, and any teammate can pick for it.
 */
export function stillPicking(play: StandardPlayView): string[] {
  const round = play.round;
  return round.playingSeats
    .filter((seat) => !round.pickedSeats.includes(seat) && seat !== play.you.seat)
    .map((seat) => seatName(play, seat));
}

/** The waiting line for the pick: "Waiting for Cleo and Dev to pick." */
export function pickWaitingLine(play: StandardPlayView): string {
  const names = stillPicking(play);
  return names.length === 0 ? 'Waiting for everyone else to pick.' : `Waiting for ${listNames(names)} to pick.`;
}
