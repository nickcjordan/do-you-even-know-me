// "Larger text": a switch in the Scores panel for anyone who finds the words small. It is this
// phone's own setting, kept in localStorage, and it is one change at the root of the page:
// `data-text="large"` on <html>, which styles/tokens.css turns into a bigger root font size
// (every --fs-* size is in rem) and a bigger print point for the cards.
//
// It has to be on before anything is drawn, or the page would show at the usual size and then
// jump. So index.html sets the attribute itself, in a few lines of script in its <head> that
// must agree with this file (textSize.test.ts runs that script to check). This file then keeps
// it right as the address changes, and when the switch is tapped.
//
// The TV page is left alone: it is sized in its own unit to fit a 16:9 screen (styles/tv.css).

export const TEXT_KEY = 'dykm:text';

/** What localStorage holds, read as a setting. Text is the usual size until someone asks for larger. */
export function largeFromStored(stored: string | null): boolean {
  return stored === 'large';
}

export function largeToStored(large: boolean): string {
  return large ? 'large' : 'normal';
}

/** Whether a page takes the setting. Every page does but the TV page, /game/CODE/tv. */
export function textSizeApplies(pathname: string): boolean {
  return !/^\/game\/[^/]+\/tv\/?$/.test(pathname);
}

/** The part of localStorage this needs, so a test can stand in for it. */
export type TextStorage = Pick<Storage, 'getItem' | 'setItem'>;

/** The part of <html> this needs. */
export interface TextRoot {
  dataset: { text?: string };
}

// Used when storage is off (private browsing), so the choice still lasts for the visit.
let remembered: boolean | undefined;

/** The phone's own storage, or nothing where there is none to be had. Reading it can throw. */
function ownStorage(): TextStorage | undefined {
  try {
    return window.localStorage;
  } catch {
    return undefined;
  }
}

export function largeText(storage: TextStorage | undefined = ownStorage()): boolean {
  try {
    const stored = storage?.getItem(TEXT_KEY) ?? null;
    if (stored !== null) return largeFromStored(stored);
  } catch {
    // storage is off: `remembered` covers this visit
  }
  return remembered ?? largeFromStored(null);
}

export function saveLargeText(large: boolean, storage: TextStorage | undefined = ownStorage()): void {
  remembered = large;
  try {
    storage?.setItem(TEXT_KEY, largeToStored(large));
  } catch {
    // nothing to do: see largeText
  }
}

/** Puts the setting on the page, or takes it off: for a page that doesn't take it, always off. */
export function showTextSize(large: boolean, pathname: string, root: TextRoot = document.documentElement): void {
  if (large && textSizeApplies(pathname)) root.dataset.text = 'large';
  else delete root.dataset.text;
}

/** Only for tests: forgets what was remembered for the visit. */
export function forgetTextSizeForTests(): void {
  remembered = undefined;
}
