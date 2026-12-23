// Keeps the phone's screen on while it matters.
//
// The game is mostly talking: a round can go a minute or two with nobody touching a phone,
// which is long enough for every screen at the table to dim and lock. The Screen Wake Lock
// API asks the browser to hold the screen on. The browser drops the lock by itself whenever
// the page is hidden, so it is asked for again each time the page comes back.
//
// Where the API is missing, or the phone says no (low battery, power saver), nothing
// happens and the page works as it did before.

import { useEffect } from 'react';

export function useWakeLock(active: boolean): void {
  useEffect(() => {
    if (!active || !('wakeLock' in navigator)) return;
    let lock: WakeLockSentinel | null = null;
    let asking = false;
    let done = false;

    async function hold() {
      if (done || asking || document.visibilityState !== 'visible') return;
      if (lock !== null && !lock.released) return;
      asking = true;
      try {
        const got = await navigator.wakeLock.request('screen');
        // The screen was turned off, or the game ended, while the phone was answering.
        if (done) void got.release().catch(() => undefined);
        else lock = got;
      } catch {
        // Refused. The next time the page comes back, it asks again.
      } finally {
        asking = false;
      }
    }

    void hold();
    document.addEventListener('visibilitychange', hold);
    return () => {
      done = true;
      document.removeEventListener('visibilitychange', hold);
      void lock?.release().catch(() => undefined);
    };
  }, [active]);
}
