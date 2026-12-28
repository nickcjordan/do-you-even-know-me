// The timer on the table's guess, as a phone shows it: the time left, a bar that shrinks, and
// a few words. GameScreen puts it in the strip that stays at the top of the screen, so it is in
// view however far a long row has been scrolled.
//
// Nothing here is said by hue. The last seconds are larger digits on a solid block and a line
// of words. Time's up is an empty bar and the words.

import '../styles/guessTimer.css';

import type { GameView } from '@dykm/engine';
import { LAST_SECONDS, clockText, guessEndsAt, shareLeft, timerState, useCountdown } from './useCountdown';
import type { Clock, TimerState } from './useCountdown';

/**
 * What goes beside the digits. `brief` is for the TV, where the stage's title already says
 * whose time it is.
 */
export function timerWords(state: TimerState, brief = false): string {
  if (state === 'done') return 'Time’s up';
  if (state === 'last') return `Last ${LAST_SECONDS} seconds`;
  return brief ? 'left' : 'left for the table’s guess';
}

/**
 * How full the bar is drawn, from 1 down to 0. The bar glides for a second after each tick, so
 * it is aimed at where it should be when the next one comes, and is empty exactly at zero.
 */
export function barShare(left: number, total: number): number {
  return shareLeft(Math.max(0, left - 1), total);
}

interface GuessTimerProps {
  view: GameView;
  now: Clock;
  /** Fewer words beside the digits (the TV). */
  brief?: boolean;
}

/** Draws nothing unless the table's guess is on the clock. */
export function GuessTimer({ view, now, brief = false }: GuessTimerProps) {
  const left = useCountdown(guessEndsAt(view), now);
  if (left === null) return null;
  const state = timerState(left);
  return (
    <div className={`guess-timer guess-timer--${state}`} role="timer" aria-label="Time left for the table’s guess">
      <span className="guess-timer__time">{clockText(left)}</span>
      {/* Read out when it changes: twice a round, and never once a second like the digits. */}
      <span className="guess-timer__words" aria-live="polite">
        {timerWords(state, brief)}
      </span>
      <span className="guess-timer__bar" aria-hidden="true">
        <span className="guess-timer__fill" style={{ width: `${barShare(left, view.rules.guessSeconds) * 100}%` }} />
      </span>
    </div>
  );
}
