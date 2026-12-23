// Every player this phone holds, per game code. Most phones hold one. A phone that is passed
// around holds several: "Add someone on this phone" in the lobby adds to the list. The list is
// kept in localStorage beside the player id, and sent as `held` with every `hello`, so the
// server knows all of them are here and not only the one on screen.

import type { ClientMessage, PlayerId } from '@dykm/engine';
import { useCallback, useSyncExternalStore } from 'react';

const key = (code: string): string => `dykm:held:${code}`;

/** The lists as last read or written, so every reader gets the same array until it changes. */
const cache = new Map<string, PlayerId[]>();
const listeners = new Set<() => void>();

function read(code: string): PlayerId[] {
  try {
    const stored: unknown = JSON.parse(window.localStorage.getItem(key(code)) ?? '[]');
    if (!Array.isArray(stored)) return [];
    return [...new Set(stored.filter((id): id is PlayerId => typeof id === 'string' && id !== ''))];
  } catch {
    return []; // storage is off, or holds something else: the phone holds who it is told this visit
  }
}

/** The players this phone holds for a game, in the order they were added. */
export function loadHeld(code: string): PlayerId[] {
  let held = cache.get(code);
  if (!held) {
    held = read(code);
    cache.set(code, held);
  }
  return held;
}

function write(code: string, held: PlayerId[]): void {
  cache.set(code, held);
  try {
    if (held.length > 0) window.localStorage.setItem(key(code), JSON.stringify(held));
    else window.localStorage.removeItem(key(code));
  } catch {
    // nothing to do: the list still lives in memory for this visit
  }
  for (const listener of listeners) listener();
}

/** This phone holds this player too. */
export function rememberHeld(code: string, playerId: PlayerId): void {
  const held = loadHeld(code);
  if (!held.includes(playerId)) write(code, [...held, playerId]);
}

/** Forget the held players `keep` turns down: the ones who left the game or were removed. */
export function keepHeld(code: string, keep: (playerId: PlayerId) => boolean): void {
  const held = loadHeld(code);
  const kept = held.filter(keep);
  if (kept.length !== held.length) write(code, kept);
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** The players this phone holds for a game, kept up to date. */
export function useHeld(code: string): PlayerId[] {
  const get = useCallback(() => loadHeld(code), [code]);
  return useSyncExternalStore(subscribe, get, get);
}

type Hello = Extract<ClientMessage, { action: 'hello' }>;

/**
 * A `hello` with the list of everyone this phone holds, when it holds anyone besides the player
 * it is showing. A phone with one player says hello as it always has.
 */
export function withHeld(hello: Hello): Hello {
  const held = loadHeld(hello.code);
  if (!held.some((id) => id !== hello.playerId)) return hello;
  return { ...hello, held };
}
