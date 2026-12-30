// "Something broke?": a player's note about a problem, passed on to whoever looks after the
// site. This file is the report itself: what it holds, how a note is checked, and the words of
// the message it becomes. Sending it is a port the handler is given (`Deps.sendReport`): the
// Lambda publishes to the alerts topic (sns-reports.ts), and the dev server prints it.
//
// A report is built from a handful of facts about the game and nothing else. It never holds a
// hand, a card, a pick or an order, and nothing here ever sees the site's password.

import { REPORT_NOTE_MAX } from '@dykm/engine';
import type { Game } from '@dykm/engine';

/** The most reports one game may send. A stuck phone or a bored thumb can't fill an inbox. */
export const MAX_REPORTS_PER_GAME = 5;

/**
 * The most reports every game together may send in one day (UTC). A game is free to make, so
 * five a game is no limit at all for somebody who makes games to send reports from. Fifty
 * leaves plenty of room for a day of real trouble.
 */
export const MAX_REPORTS_PER_DAY = 50;

export const REPORT_PLAYERS_ONLY = 'Only players in this game can send a report.';
export const REPORT_EMPTY = 'Write a few words about what happened first.';
export const REPORT_TOO_LONG = `That’s too long to send. Keep it to ${REPORT_NOTE_MAX} characters.`;
export const REPORT_LIMIT = `This game has already sent ${MAX_REPORTS_PER_GAME} reports, which is the most one game can send.`;
export const REPORT_DAY_LIMIT = 'No more reports can be sent today. Please try again tomorrow.';
export const REPORT_FAILED = 'That didn’t send. Please try again in a moment.';

export interface ProblemReport {
  /** When the server took the report, in epoch milliseconds. */
  at: number;
  code: string;
  /** The reporter's name in the game. */
  reporter: string;
  /** Where the game is: "Lobby", "Finished", or the mode, round, and phase being played. */
  stage: string;
  version: number;
  players: number;
  /** How many of those players are bots. */
  bots: number;
  /** Which of the game's reports this is, counting from 1. */
  number: number;
  /** The player's own words, trimmed and checked. */
  note: string;
}

/**
 * Control characters other than a line break and a tab. They can't be typed on a phone, and a
 * message with them in it may be refused on its way out.
 */
const CONTROL = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g;
/** Half of a two-part character on its own, which can't be sent as text at all. */
const HALF = /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/g;

/** Text made safe to put in a plain-text message: whole characters, and nothing unprintable. */
function plain(text: string): string {
  return text.replace(HALF, '\uFFFD').replace(/\r\n?/g, '\n').replace(CONTROL, ' ');
}

/** A note as it will be sent, or why it can't be: trimmed, and 1 to `REPORT_NOTE_MAX` characters. */
export function cleanNote(raw: string): { note: string } | { error: string } {
  const note = plain(raw).trim();
  // Counted the way a name is: by character, so an emoji is one.
  const length = Array.from(note).length;
  if (length === 0) return { error: REPORT_EMPTY };
  if (length > REPORT_NOTE_MAX) return { error: REPORT_TOO_LONG };
  return { note };
}

/** The day a report is counted against, as `2026-12-25`. Days turn over at midnight UTC. */
export function reportDay(at: number): string {
  return new Date(at).toISOString().slice(0, 10);
}

const MODE_NAMES = { standard: 'Standard', team: 'Team Play', h2h: 'Head to Head' } as const;

/** Where a game is, in a few words: the lobby, the end, or the mode, round, and phase. */
export function stageOf(game: Game): string {
  if (game.status === 'lobby') return 'Lobby';
  const play = game.play;
  if (play === null) return game.status === 'finished' ? 'Finished' : 'Playing';
  const mode = MODE_NAMES[play.mode];
  if (game.status === 'finished') return `Finished (${mode}, ${play.history.length + 1} rounds)`;
  const round = play.round;
  const kind =
    play.mode === 'h2h' ? (play.round.extra ? ', an extra round' : '') : play.round.tiebreak ? ', the tiebreak round' : '';
  return `Playing ${mode}, round ${round.index + 1}${kind}, phase "${round.phase}"`;
}

/** The facts of a report, read off the game. Nothing of anyone's cards is among them. */
export function reportFrom(game: Game, reporter: string, note: string, number: number, at: number): ProblemReport {
  return {
    at,
    code: game.code,
    reporter: plain(reporter),
    stage: stageOf(game),
    version: game.version,
    players: game.players.length,
    bots: game.players.filter((player) => player.bot === true).length,
    number,
    note,
  };
}

/**
 * The subject of the message. An email subject has to be plain ASCII on one line and under 100
 * characters, so it holds the game's code and nothing a player typed.
 */
export function reportSubject(report: ProblemReport): string {
  return `Do You Even Know Me: problem reported in game ${report.code.replace(/[^A-Z0-9]/g, '')}`;
}

/** `2026-12-25 19:04:05 UTC` */
function utc(at: number): string {
  return `${new Date(at).toISOString().slice(0, 19).replace('T', ' ')} UTC`;
}

/** The message itself, as plain text. */
export function reportBody(report: ProblemReport): string {
  const players =
    report.bots === 0 ? `${report.players}` : `${report.players} (${report.bots} of them ${report.bots === 1 ? 'a bot' : 'bots'})`;
  return [
    'Someone playing Do You Even Know Me? tapped "Something broke?" and sent this.',
    '',
    `Time: ${utc(report.at)}`,
    `Game code: ${report.code}`,
    `Reported by: ${report.reporter}`,
    `Game: ${report.stage}`,
    `Game version: ${report.version}`,
    `Players: ${players}`,
    `Report ${report.number} of the ${MAX_REPORTS_PER_GAME} this game can send`,
    '',
    'What happened:',
    report.note,
    '',
    `The game's move log: node tools/game-log.mjs ${report.code} --live`,
  ].join('\n');
}
