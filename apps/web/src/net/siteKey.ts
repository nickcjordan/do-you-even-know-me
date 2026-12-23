// The site's shared password, as this device knows it.
//
// The server refuses a socket that doesn't give the password, so the device has to have it
// before it connects. It gets it one of two ways: someone types it once (GamePage asks), or
// it arrives in an invite link, after the #. Either way it is kept in localStorage, so a
// device is only ever asked once.

import { LINK_KEY_PARAM, normalizePassword } from '@dykm/engine';

const STORAGE = 'dykm:key';

/**
 * Whether the server wants a password. The deploy sets it from the same setting the server
 * reads, so the two agree. Local dev has no password unless you set one (see the README).
 */
export const PASSWORD_REQUIRED: boolean = import.meta.env.VITE_PASSWORD_REQUIRED === 'true';

// Used when storage is off (private browsing), so the password still lasts for the visit.
let remembered: string | undefined;

export function loadSiteKey(): string | undefined {
  try {
    return window.localStorage.getItem(STORAGE) ?? remembered;
  } catch {
    return remembered;
  }
}

export function saveSiteKey(key: string): void {
  remembered = key;
  try {
    window.localStorage.setItem(STORAGE, key);
  } catch {
    // nothing to do: `remembered` covers this visit
  }
}

/**
 * An invite link carries the password after the #, which browsers never send to a server.
 * This keeps it and takes it out of the address bar, and says whether there was one. Call it
 * before the app starts, and again whenever the part after the # changes.
 */
export function takeKeyFromLink(): boolean {
  const hash = window.location.hash.replace(/^#/, '');
  if (!hash) return false;
  const key = new URLSearchParams(hash).get(LINK_KEY_PARAM);
  if (key === null) return false;
  const clean = normalizePassword(key);
  if (clean) saveSiteKey(clean);
  window.history.replaceState(window.history.state, '', window.location.pathname + window.location.search);
  return clean !== '';
}

/** The invite link for a game, with the password after the # when this device knows one. */
export function inviteLink(code: string): string {
  const link = `${window.location.origin}/game/${code}`;
  const key = PASSWORD_REQUIRED ? loadSiteKey() : undefined;
  return key ? `${link}#${LINK_KEY_PARAM}=${encodeURIComponent(key)}` : link;
}
