// The noise a phone makes when it becomes your move: a short buzz, and a soft two-note chime
// made with WebAudio (no sound file). Plus the "Sound on your move" setting.
//
// Nothing here may ever throw. A browser can lack the buzz (iPhones do), lack WebAudio, or
// hold audio back until the page has been tapped; in every one of those the game goes on
// without the cue.

import { BUZZ_MS, CHIME, CHIME_PEAK, SOUND_KEY, soundFromStored, soundToStored } from './moveCue';

// ---------------------------------------------------------------------------
// The setting
// ---------------------------------------------------------------------------

// Used when storage is off (private browsing), so the choice still lasts for the visit.
let remembered: boolean | undefined;

export function soundOn(): boolean {
  try {
    const stored = window.localStorage.getItem(SOUND_KEY);
    if (stored !== null) return soundFromStored(stored);
  } catch {
    // storage is off: `remembered` covers this visit
  }
  return remembered ?? soundFromStored(null);
}

export function saveSound(on: boolean): void {
  remembered = on;
  try {
    window.localStorage.setItem(SOUND_KEY, soundToStored(on));
  } catch {
    // nothing to do: see soundOn
  }
}

// ---------------------------------------------------------------------------
// The buzz
// ---------------------------------------------------------------------------

export function buzz(): void {
  try {
    if (typeof navigator.vibrate === 'function') navigator.vibrate([...BUZZ_MS]);
  } catch {
    // no buzz on this phone
  }
}

// ---------------------------------------------------------------------------
// The chime
// ---------------------------------------------------------------------------

/** If the phone takes longer than this to give audio back, the chime is skipped, not played late. */
const TOO_LATE_MS = 600;

let audio: AudioContext | null = null;

function makeAudio(): AudioContext | null {
  const Ctor: typeof AudioContext | undefined =
    window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  return Ctor ? new Ctor() : null;
}

/**
 * Browsers keep a page silent until someone has tapped it. Call this from a tap or a key
 * press: it makes the page's one AudioContext, or wakes it, so that a chime can play later
 * when nobody is touching the phone.
 */
export function unlockSound(): void {
  try {
    audio ??= makeAudio();
    if (audio !== null && audio.state !== 'running') void Promise.resolve(audio.resume()).catch(() => undefined);
  } catch {
    // no sound on this browser
  }
}

/** Plays the chime if the browser will let it. Silent, and never an error, if it won't. */
export function playChime(): void {
  try {
    const ctx = audio;
    // Never tapped, so never unlocked: the browser would hold the sound back anyway.
    if (ctx === null) return;
    if (ctx.state === 'running') {
      ring(ctx);
      return;
    }
    // The phone paused the audio (it slept, or the tab was hidden). Ask for it back, and play
    // only if it comes back at once: a chime that turns up late is worse than none.
    const asked = Date.now();
    void Promise.resolve(ctx.resume())
      .then(() => {
        if (ctx.state === 'running' && Date.now() - asked < TOO_LATE_MS) ring(ctx);
      })
      .catch(() => undefined);
  } catch {
    // no sound this time
  }
}

function ring(ctx: AudioContext): void {
  try {
    const start = ctx.currentTime + 0.02;
    for (const note of CHIME) {
      const from = start + note.at;
      const tone = ctx.createOscillator();
      const volume = ctx.createGain();
      tone.type = 'sine';
      tone.frequency.value = note.hz;
      // A quick rise and a long fall, like a struck bell, so it starts and ends without a click.
      volume.gain.setValueAtTime(0.0001, from);
      volume.gain.exponentialRampToValueAtTime(CHIME_PEAK, from + 0.015);
      volume.gain.exponentialRampToValueAtTime(0.0001, from + note.rings);
      tone.connect(volume);
      volume.connect(ctx.destination);
      tone.start(from);
      tone.stop(from + note.rings + 0.05);
    }
  } catch {
    // no sound this time
  }
}
