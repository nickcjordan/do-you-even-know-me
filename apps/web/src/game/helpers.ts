// Small helpers for reading a GameView and wording things. No game logic lives here: the
// server decides everything, and these only look names up and put words together.

import type {
  Command,
  Flip,
  GameView,
  H2HPlayView,
  PlayerId,
  SeatIndex,
  StandardPlayView,
} from '@dykm/engine';

/** Everything a device can send besides joining. */
export type ActCommand = Exclude<Command, { type: 'join' }>;

/** How a "Something broke?" report went. When it didn't go, `message` says why, fit to show. */
export type ReportResult = { ok: true } | { ok: false; message: string };

/** What a screen can do. The real ones talk to the server; the gallery's do nothing. */
export interface GameActions {
  act: (command: ActCommand) => void;
  join: (name: string) => void;
  claim: (playerId: PlayerId) => void;
  /** "Add someone on this phone". Left out where a phone can't hold more players (the gallery). */
  addHeld?: (name: string) => void;
  /**
   * "Something broke?": sends a note to whoever looks after the site, and says how it went. It
   * always answers, and never throws. Left out, the link isn't shown.
   */
  report?: (note: string) => Promise<ReportResult>;
  /**
   * Tells the server the table's time is up. The phone sends it by itself when the countdown
   * reaches zero, and nothing it leads to is ever shown as an error. Left out where nothing may
   * be sent (the gallery).
   */
  timeUp?: () => void;
}

export function playerName(view: GameView, id: PlayerId | null | undefined): string {
  if (!id) return 'Someone';
  return view.players.find((p) => p.id === id)?.name ?? 'Someone';
}

/** "Ana", "Ana and Ben", "Ana, Ben, and Cleo": Oxford comma always. */
export function listNames(names: string[]): string {
  if (names.length === 0) return '';
  if (names.length === 1) return names[0] ?? '';
  if (names.length === 2) return `${names[0]} and ${names[1]}`;
  return `${names.slice(0, -1).join(', ')}, and ${names[names.length - 1]}`;
}

/** "Ana’s", "James’s". */
export function possessive(name: string): string {
  return `${name}’s`;
}

export function plural(n: number, one: string, many = `${one}s`): string {
  return `${n} ${n === 1 ? one : many}`;
}

/** The verb for the round: "love" or "loathe". */
export function flipVerb(flip: Flip): string {
  return flip === 'love' ? 'love' : 'loathe';
}

/** A seat's name for display: the player, or "Team 2". */
export function seatName(play: StandardPlayView, seat: SeatIndex): string {
  return play.seats[seat]?.name ?? 'Someone';
}

/** The names of a seat's members, for a line under a team's name. */
export function seatMembers(view: GameView, play: StandardPlayView, seat: SeatIndex): string[] {
  return (play.seats[seat]?.members ?? []).map((id) => playerName(view, id));
}

/** The Judge by name. In Team Play this is the one teammate judging. */
export function judgeName(view: GameView, play: StandardPlayView | H2HPlayView): string {
  return playerName(view, play.mode === 'h2h' ? play.round.judge : play.round.judgePlayer);
}

export function isHost(view: GameView): boolean {
  return view.you?.isHost === true;
}

export function hostName(view: GameView): string {
  return playerName(view, view.hostId);
}

/** "1st", "2nd", "3rd", "4th". */
export function ordinal(n: number): string {
  const tens = n % 100;
  if (tens >= 11 && tens <= 13) return `${n}th`;
  const last = n % 10;
  if (last === 1) return `${n}st`;
  if (last === 2) return `${n}nd`;
  if (last === 3) return `${n}rd`;
  return `${n}th`;
}
