// The cue when it becomes your move: what sets it off, and what it is made of. Everything
// here is plain data and decisions, so it can be tested. The noise itself is in moveSound.ts,
// and useMoveCue.ts ties the two to a screen.

import { isYourMove } from '@dykm/engine';
import type { GameView, PlayerId } from '@dykm/engine';

/** What the cue needs from a view: who this device is, and whether the game is waiting on them. */
export interface MoveState {
  who: PlayerId | null;
  yours: boolean;
}

export function moveState(view: GameView): MoveState {
  return { who: view.you?.id ?? null, yours: isYourMove(view) && !onlyBackup(view) };
}

/**
 * At the scores, the Judge taps "Next round", and the host may tap it too in case the Judge
 * can't. That makes it the host's move as far as the game goes, but a host who was cued every
 * round would learn to ignore the cue. So the host is only cued when the Judge can't tap: a
 * bot, or a phone that is away.
 */
function onlyBackup(view: GameView): boolean {
  if (view.status !== 'playing' || view.play === null || view.you === null) return false;
  if (view.play.round.phase !== 'scored') return false;
  const judgeId = view.play.mode === 'h2h' ? view.play.round.judge : view.play.round.judgePlayer;
  if (view.you.id === judgeId) return false;
  const judge = view.players.find((player) => player.id === judgeId);
  return judge !== undefined && judge.connected && !judge.bot;
}

/**
 * Whether going from one look at the game to the next should buzz and chime. Only when the
 * move becomes yours while you watch:
 *
 * - `before` is null on a page's first look. A page that opens on your move stays quiet: you
 *   are already looking at it.
 * - A device that has just become someone ("That's me", or joining) stays quiet too. It was a
 *   different viewer a moment ago, so nothing changed for that player.
 * - Staying on your move through several steps (the Judge flips, then picks a Lens) cues once.
 */
export function shouldCue(before: MoveState | null, now: MoveState): boolean {
  return before !== null && before.who === now.who && !before.yours && now.yours;
}

/** What the tab's title starts with while it is your move. */
export const YOUR_MOVE_TITLE = 'Your move · ';

// ---------------------------------------------------------------------------
// The "Sound on your move" setting
// ---------------------------------------------------------------------------

export const SOUND_KEY = 'dykm:sound';

/** What localStorage holds, read as a setting. The sound is on until someone turns it off. */
export function soundFromStored(stored: string | null): boolean {
  return stored !== 'off';
}

export function soundToStored(on: boolean): string {
  return on ? 'on' : 'off';
}

// ---------------------------------------------------------------------------
// What the cue is made of
// ---------------------------------------------------------------------------

export interface ChimeNote {
  /** Pitch. */
  hz: number;
  /** When it starts, in seconds from the start of the chime. */
  at: number;
  /** How long it rings, in seconds. */
  rings: number;
}

/** Two soft notes, the second a fourth above the first (E5, then A5). */
export const CHIME: readonly ChimeNote[] = [
  { hz: 659.25, at: 0, rings: 0.24 },
  { hz: 880, at: 0.17, rings: 0.45 },
];

/** How loud a note gets, where 1 is as loud as the phone goes. */
export const CHIME_PEAK = 0.14;

/** Two short buzzes, in milliseconds: on, off, on. */
export const BUZZ_MS: readonly number[] = [70, 60, 70];
