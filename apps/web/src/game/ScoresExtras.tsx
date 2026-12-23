// The few things at the bottom of the Scores panel that aren't scores: the "Sound on your
// move" switch. They live here because the panel is one tap away on every screen of a game
// and out of the way the rest of the time.

import '../styles/scoresExtras.css';

import { useState } from 'react';
import { playChime, saveSound, soundOn, unlockSound } from './moveSound';

interface ScoresExtrasProps {
  /** False for a device that is only watching: nothing is ever its move, so it has no cue to set. */
  playing: boolean;
}

export function ScoresExtras({ playing }: ScoresExtrasProps) {
  if (!playing) return null;
  return (
    <div className="scores-extras">
      <SoundToggle />
    </div>
  );
}

/** "Sound on your move": on until someone turns it off, and remembered on this phone. */
export function SoundToggle() {
  const [on, setOn] = useState(() => soundOn());

  function change(next: boolean) {
    setOn(next);
    saveSound(next);
    if (!next) return;
    // Turning it on plays it once, so you know what to listen for. The tap also unlocks audio.
    unlockSound();
    playChime();
  }

  return (
    <label className="choice choice--switch">
      <input type="checkbox" role="switch" checked={on} onChange={(event) => change(event.target.checked)} />
      <span className="choice__text">
        <span className="strong">Sound on your move</span>
        <span className="small">A soft chime when the game is waiting on you.</span>
      </span>
      <span className="choice__state" aria-hidden="true">
        {on ? 'On' : 'Off'}
      </span>
    </label>
  );
}
