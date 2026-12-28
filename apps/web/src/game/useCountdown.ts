// The timer on the table's guess, for the screens.
//
// The server says when the guess closes (`guessEndsAt`, a time on its own clock), and every view
// it sends says what that clock read. A phone's own clock can be minutes out, so nothing here
// reads the time off the phone directly: each screen is handed a `Clock`, which tells the
// server's time as well as this device can know it. The dev gallery hands in one that stands
// still, so its screens look the same on every visit.
//
// Nothing here decides when the guess closes. The server does, by its own clock. A phone only
// counts down, and says "time's up" when it gets to zero (see `useTimeUp`).

import type { GameView } from '@dykm/engine';
import { useEffect, useRef, useState } from 'react';

/** Tells the time, in ms, on the server's clock. */
export type Clock = () => number;

/**
 * How far ahead of this device's clock the server's is, from a message that says what the
 * server's clock read when it was sent. A message takes a moment to arrive, so this always
 * comes out a little low and never high: a countdown runs a touch late, never early. With no
 * reading (a server from before the timer) the device's own clock has to do.
 */
export function clockOffset(serverNow: number | undefined, deviceNow: number): number {
  return typeof serverNow === 'number' && Number.isFinite(serverNow) ? serverNow - deviceNow : 0;
}

/**
 * When the table's guess closes, in ms on the server's clock. null whenever no guess is on the
 * clock: another phase, Head to Head, a tiebreak, a game with the timer off, or a server from
 * before the timer (which leaves the time out).
 */
export function guessEndsAt(view: GameView): number | null {
  const play = view.play;
  if (view.status !== 'playing' || play === null || play.mode === 'h2h') return null;
  const round = play.round;
  if (round.phase !== 'guess') return null;
  return typeof round.guessEndsAt === 'number' ? round.guessEndsAt : null;
}

/**
 * Whole seconds left before `endsAt`, counted the way a kitchen timer shows them: "0:01" stays
 * up until the last second is spent. Never below 0. null when there is no timer.
 */
export function secondsLeft(endsAt: number | null | undefined, now: number): number | null {
  if (typeof endsAt !== 'number') return null;
  return Math.max(0, Math.ceil((endsAt - now) / 1000));
}

/** 75 reads "1:15", and 8 reads "0:08". */
export function clockText(seconds: number): string {
  const whole = Math.max(0, Math.floor(seconds));
  return `${Math.floor(whole / 60)}:${String(whole % 60).padStart(2, '0')}`;
}

/** The last stretch, when the screens say so in words and the digits grow. */
export const LAST_SECONDS = 10;

/** Where a countdown stands. `last` is its final seconds, `done` is zero. */
export type TimerState = 'running' | 'last' | 'done';

export function timerState(left: number): TimerState {
  if (left <= 0) return 'done';
  return left <= LAST_SECONDS ? 'last' : 'running';
}

/** How much of the time is left, from 1 (all of it) down to 0, for the bar that shrinks. */
export function shareLeft(left: number, total: number): number {
  if (!(total > 0)) return left > 0 ? 1 : 0;
  return Math.min(1, Math.max(0, left / total));
}

/** How long until the seconds left next change. After zero, a second: there is nothing to wait for. */
export function msToNextSecond(endsAt: number, now: number): number {
  const ms = endsAt - now;
  if (ms <= 0) return 1000;
  return ms % 1000 || 1000;
}

/**
 * The seconds left before `endsAt`, kept up to date: the screen is drawn again each time the
 * number changes. null when there is no timer.
 *
 * `now` has to be the same function from one render to the next.
 */
export function useCountdown(endsAt: number | null | undefined, now: Clock): number | null {
  const [, beat] = useState(0);
  useEffect(() => {
    if (typeof endsAt !== 'number') return;
    let timer = 0;
    const tick = (): void => {
      beat((n) => n + 1);
      wait();
    };
    // Each wait runs to the next whole second on the server's clock, so every phone changes
    // its digits at the same moment, and a tab that was asleep is right again on its next tick.
    const wait = (): void => {
      timer = window.setTimeout(tick, msToNextSecond(endsAt, now()));
    };
    wait();
    return () => window.clearTimeout(timer);
  }, [endsAt, now]);
  return secondsLeft(endsAt, now());
}

// ---------------------------------------------------------------------------
// Saying "time's up"
// ---------------------------------------------------------------------------

/** While the guess is still open after its time: how often a phone says "time's up" again. */
export const TIME_UP_AGAIN_MS = 4000;

/**
 * What a phone does about the timer right now. Before the time, nothing, and `againIn` is when
 * to look again (a second at most, in case the clock is put right meanwhile). From the time
 * on, it says "time's up", and says it again after `againIn` if the guess is still open: the
 * message may have been lost, or this phone may have been offline.
 */
export function timeUpStep(endsAt: number, now: number): { send: boolean; againIn: number } {
  const ms = endsAt - now;
  return ms > 0 ? { send: false, againIn: Math.min(ms, 1000) } : { send: true, againIn: TIME_UP_AGAIN_MS };
}

/**
 * Closes the table's guess when its time runs out.
 *
 * The server has nothing that wakes it up when a timer ends: it only acts when a message
 * arrives. So every player's phone tells it "time's up" at zero, and the server checks its own
 * clock before it believes one. The first to arrive closes the guess and the rest are turned
 * down, without a word to anyone (the server never answers this one with an error).
 *
 * `endsAt` is null whenever this device has nothing to say: no timer, or it isn't a player's.
 * `send` is left out where nothing may be sent (the dev gallery).
 */
export function useTimeUp(endsAt: number | null, now: Clock, send: (() => void) | undefined): void {
  const latest = useRef({ now, send });
  latest.current = { now, send };
  const sends = send !== undefined;
  useEffect(() => {
    if (endsAt === null || !sends) return;
    let timer = 0;
    const look = (): void => {
      const step = timeUpStep(endsAt, latest.current.now());
      if (step.send) latest.current.send?.();
      timer = window.setTimeout(look, step.againIn);
    };
    look();
    return () => window.clearTimeout(timer);
  }, [endsAt, sends]);
}
