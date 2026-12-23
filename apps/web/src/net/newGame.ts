// "New game": a game is made because somebody asked for one, never because a link was opened.
//
// Opening /game/CODE only finds a game. The device that tapped "New game" is the one that asks
// the server to make it, and only until the game answers. Which code it is waiting on is kept
// in memory, not in the address or in storage, so a refresh, a shared link or the Back button
// can never ask for the same code twice: they load the game that is there.

import { PROTOCOL_VERSION } from '@dykm/engine';
import { makeCode } from './playerStore';

/** How many taken codes in a row "New game" tries past before it stops. Chance doesn't get there. */
export const NEW_GAME_TRIES = 5;

/** What a page adds to its `hello`: its protocol version, and `create` for the game it asked for. */
export interface HelloExtras {
  v: number;
  create?: true;
}

export interface NewGames {
  /** A fresh code for a new game. Its page will ask the server to make it. */
  start: () => string;
  /** Whether this device is still waiting for the server to make the game with this code. */
  wants: (code: string) => boolean;
  /** The game answered. From here on this device only ever opens it. */
  found: (code: string) => void;
  /**
   * The server said this code already has a game. Gives the next code to ask for, or null when
   * this device wasn't asking for that code, or has now been told NEW_GAME_TRIES times in a row.
   * Asked twice about the same code, it gives the same answer.
   */
  another: (code: string) => string | null;
  says: (code: string) => HelloExtras;
}

/** `make` gives a random code. Tests pass their own. */
export function newGames(make: () => string): NewGames {
  let pending: string | null = null;
  let taken = 0;
  let last: { from: string; to: string | null } | null = null;

  const wants = (code: string): boolean => pending === code;

  return {
    start() {
      pending = make();
      taken = 0;
      last = null;
      return pending;
    },
    wants,
    found(code) {
      if (!wants(code)) return;
      pending = null;
      taken = 0;
    },
    another(code) {
      if (last?.from === code) return last.to;
      if (!wants(code)) return null;
      taken += 1;
      let next: string | null = null;
      if (taken < NEW_GAME_TRIES) {
        next = make();
        // The same code again would be turned down again.
        for (let i = 0; i < 20 && next === code; i++) next = make();
      }
      pending = next;
      last = { from: code, to: next };
      return next;
    },
    says(code) {
      return wants(code) ? { v: PROTOCOL_VERSION, create: true } : { v: PROTOCOL_VERSION };
    },
  };
}

/** The page's own: one per tab, gone on a refresh. */
export const newGame: NewGames = newGames(makeCode);
