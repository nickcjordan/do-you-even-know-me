// Which player this device is, per game code. Identity is on the honor system: the id the
// server hands out on `welcome` is kept in localStorage and sent back with every `hello`.

import { CODE_ALPHABET, CODE_LENGTH } from '@dykm/engine';
import type { PlayerId } from '@dykm/engine';

const key = (code: string): string => `dykm:player:${code}`;

export function loadPlayerId(code: string): PlayerId | undefined {
  try {
    return window.localStorage.getItem(key(code)) ?? undefined;
  } catch {
    return undefined; // storage is off (private browsing); the game still works for this visit
  }
}

export function savePlayerId(code: string, playerId: PlayerId): void {
  try {
    window.localStorage.setItem(key(code), playerId);
  } catch {
    // nothing to do: see loadPlayerId
  }
}

/** A fresh 4-character game code. */
export function makeCode(): string {
  const picks = new Uint32Array(CODE_LENGTH);
  window.crypto.getRandomValues(picks);
  return Array.from(picks, (n) => CODE_ALPHABET[n % CODE_ALPHABET.length]).join('');
}

/**
 * Uppercases what someone typed and drops anything that isn't a letter or a number. New codes
 * skip look-alike characters, but the server takes any letter or digit, so this does too.
 */
export function cleanCode(input: string): string {
  return input
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '')
    .slice(0, CODE_LENGTH);
}

export function isCode(value: string): boolean {
  return value.length === CODE_LENGTH && /^[A-Z0-9]+$/.test(value);
}
