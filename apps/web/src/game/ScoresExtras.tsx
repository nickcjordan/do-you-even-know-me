// The few things at the bottom of the Scores panel that aren't scores: the "Sound on your
// move" and "Larger text" switches, the link to the TV page, and "Something broke?". They live
// here because the panel is one tap away on every screen of a game and out of the way the rest
// of the time.

import '../styles/scoresExtras.css';

import { useState } from 'react';
import { largeText, saveLargeText, showTextSize } from '../textSize';
import type { GameActions } from './helpers';
import { playChime, saveSound, soundOn, unlockSound } from './moveSound';
import { ReportProblem } from './ReportProblem';
import { TvLink } from './TvLink';

interface ScoresExtrasProps {
  /** The game's code, for the TV page's link. */
  code: string;
  /** False for a device that is only watching: nothing is ever its move, so it has no cue to set. */
  playing: boolean;
  /** Sends a "Something broke?" report. Left out, or on a device that is only watching, there is no link. */
  report?: GameActions['report'];
}

export function ScoresExtras({ code, playing, report }: ScoresExtrasProps) {
  return (
    <div className="scores-extras">
      {playing ? <SoundToggle /> : null}
      <LargeTextToggle />
      <TvLink code={code} />
      {playing && report ? <ReportProblem report={report} /> : null}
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

/**
 * "Larger text": off until someone turns it on, and remembered on this phone. Like the sound
 * switch it says On or Off in words, and the knob moves: the state is never a color alone.
 */
export function LargeTextToggle() {
  const [on, setOn] = useState(() => largeText());

  function change(next: boolean) {
    setOn(next);
    saveLargeText(next);
    // The page changes size under the finger, which is the confirmation.
    showTextSize(next, window.location.pathname);
  }

  return (
    <label className="choice choice--switch">
      <input type="checkbox" role="switch" checked={on} onChange={(event) => change(event.target.checked)} />
      <span className="choice__text">
        <span className="strong">Larger text</span>
        <span className="small">Bigger words on this phone, cards included.</span>
      </span>
      <span className="choice__state" aria-hidden="true">
        {on ? 'On' : 'Off'}
      </span>
    </label>
  );
}
