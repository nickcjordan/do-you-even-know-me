// The cue when it becomes your move. A round is mostly talking, with phones face down on the
// table, so the phone says so itself: it buzzes (where it can), plays a soft chime (unless
// "Sound on your move" is off), and the status box pulses once. The tab's title starts with
// "Your move" for as long as it is.

import '../styles/moveCue.css';

import type { GameView } from '@dykm/engine';
import { useEffect, useRef } from 'react';
import { useTitleFlag } from '../pages/useTitle';
import { YOUR_MOVE_TITLE, moveState, shouldCue } from './moveCue';
import type { MoveState } from './moveCue';
import { buzz, playChime, soundOn, unlockSound } from './moveSound';

/** How long the page is marked for the pulse. The animation itself is in moveCue.css. */
const PULSE_MS = 1600;

/** Marks the page so the status box pulses, and returns how to take the mark off early. */
function pulse(): () => void {
  const root = document.documentElement;
  root.setAttribute('data-move-cue', '');
  const timer = window.setTimeout(() => root.removeAttribute('data-move-cue'), PULSE_MS);
  return () => {
    window.clearTimeout(timer);
    root.removeAttribute('data-move-cue');
  };
}

export function useMoveCue(view: GameView): void {
  const { who, yours } = moveState(view);
  const before = useRef<MoveState | null>(null);

  useEffect(() => {
    const now: MoveState = { who, yours };
    const cue = shouldCue(before.current, now);
    before.current = now;
    if (!cue) return;
    buzz();
    if (soundOn()) playChime();
    return pulse();
  }, [who, yours]);

  useTitleFlag(yours ? YOUR_MOVE_TITLE : null);

  // A browser plays no sound until the page has been tapped. Every tap and key press here
  // unlocks it (or wakes it after the phone has slept), ready for a chime nobody taps for.
  useEffect(() => {
    const unlock = () => {
      if (soundOn()) unlockSound();
    };
    const events = ['pointerup', 'click', 'keydown'] as const;
    for (const event of events) window.addEventListener(event, unlock);
    return () => {
      for (const event of events) window.removeEventListener(event, unlock);
    };
  }, []);
}
