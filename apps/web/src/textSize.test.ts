import { readFileSync } from 'node:fs';
import { beforeEach, describe, expect, it } from 'vitest';
import {
  TEXT_KEY,
  forgetTextSizeForTests,
  largeFromStored,
  largeText,
  largeToStored,
  saveLargeText,
  showTextSize,
  textSizeApplies,
} from './textSize';
import type { TextRoot, TextStorage } from './textSize';

/** A localStorage that works. */
function storage(start: Record<string, string> = {}): TextStorage & { held: Record<string, string> } {
  const held = { ...start };
  return {
    held,
    getItem: (key) => held[key] ?? null,
    setItem: (key, value) => {
      held[key] = value;
    },
  };
}

/** A localStorage that is switched off, as in some private windows: every use throws. */
const broken: TextStorage = {
  getItem: () => {
    throw new Error('storage is off');
  },
  setItem: () => {
    throw new Error('storage is off');
  },
};

const root = (text?: string): TextRoot => ({ dataset: text === undefined ? {} : { text } });

beforeEach(() => {
  forgetTextSizeForTests();
});

describe('the stored "Larger text" setting', () => {
  it('is off until someone turns it on', () => {
    expect(largeFromStored(null)).toBe(false);
    expect(largeText(storage())).toBe(false);
  });

  it('reads back what was stored', () => {
    expect(largeFromStored(largeToStored(true))).toBe(true);
    expect(largeFromStored(largeToStored(false))).toBe(false);
  });

  it('reads anything it does not know as off', () => {
    for (const odd of ['', 'LARGE', 'true', '1', 'huge', ' large']) expect(largeFromStored(odd)).toBe(false);
  });

  it('is kept under one key, as a word', () => {
    expect(TEXT_KEY).toBe('dykm:text');
    const phone = storage();
    saveLargeText(true, phone);
    expect(phone.held).toEqual({ 'dykm:text': 'large' });
    saveLargeText(false, phone);
    expect(phone.held).toEqual({ 'dykm:text': 'normal' });
  });

  it('is remembered across visits: a fresh page reads what the last one saved', () => {
    const phone = storage();
    saveLargeText(true, phone);
    forgetTextSizeForTests(); // a new page load remembers nothing but what is stored
    expect(largeText(phone)).toBe(true);
    saveLargeText(false, phone);
    forgetTextSizeForTests();
    expect(largeText(phone)).toBe(false);
  });

  it('leaves the other settings on the phone alone', () => {
    const phone = storage({ 'dykm:sound': 'off', 'dykm:player:ABCD': 'p1' });
    saveLargeText(true, phone);
    expect(phone.held).toEqual({ 'dykm:sound': 'off', 'dykm:player:ABCD': 'p1', 'dykm:text': 'large' });
  });

  it('lasts for the visit when storage is off, and never throws', () => {
    expect(largeText(broken)).toBe(false);
    expect(() => saveLargeText(true, broken)).not.toThrow();
    expect(largeText(broken)).toBe(true);
    saveLargeText(false, broken);
    expect(largeText(broken)).toBe(false);
  });

  it('works with no storage at all', () => {
    expect(largeText(undefined)).toBe(false);
    saveLargeText(true, undefined);
    expect(largeText(undefined)).toBe(true);
  });

  it('believes storage over what it remembers, so two tabs agree after a reload', () => {
    const phone = storage();
    saveLargeText(true, phone);
    phone.held[TEXT_KEY] = 'normal'; // another tab turned it off
    expect(largeText(phone)).toBe(false);
  });
});

describe('which pages take it', () => {
  it('is every page but the TV page', () => {
    for (const path of ['/', '/rules', '/game/ABCD', '/game/ABCD/', '/dev/gallery', '/game/ABCD/tv/extra', '/tv']) {
      expect(textSizeApplies(path)).toBe(true);
    }
    for (const path of ['/game/ABCD/tv', '/game/ABCD/tv/', '/game/wxyz/tv']) {
      expect(textSizeApplies(path)).toBe(false);
    }
  });
});

describe('putting it on the page', () => {
  it('marks the page when it is on, and clears the mark when it is off', () => {
    const page = root();
    showTextSize(true, '/game/ABCD', page);
    expect(page.dataset).toEqual({ text: 'large' });
    showTextSize(false, '/game/ABCD', page);
    expect(page.dataset).toEqual({});
  });

  it('never marks the TV page, and clears a mark left by the page before it', () => {
    const page = root('large');
    showTextSize(true, '/game/ABCD/tv', page);
    expect(page.dataset).toEqual({});
    // Back on a phone screen, it is on again.
    showTextSize(true, '/game/ABCD', page);
    expect(page.dataset).toEqual({ text: 'large' });
  });
});

// The page turns the setting on in its <head>, before the app has loaded, so nothing is drawn
// at the usual size first. That script can't import this file, so this runs it as written.
describe('the script in index.html', () => {
  const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
  const scripts = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map((match) => match[1] ?? '');

  /** Runs the script as a page at `pathname` would, and gives back what it left on <html>. */
  function load(pathname: string, phone: TextStorage | 'none'): { text?: string } {
    const dataset: { text?: string } = {};
    const run = new Function('localStorage', 'location', 'document', scripts[0] ?? '');
    const local =
      phone === 'none'
        ? undefined
        : { getItem: (key: string) => phone.getItem(key), setItem: (key: string, value: string) => phone.setItem(key, value) };
    run(local, { pathname }, { documentElement: { dataset } });
    return dataset;
  }

  it('is the only inline script, and comes before the app and before the page’s body', () => {
    expect(scripts).toHaveLength(1);
    expect(html.indexOf('<script>')).toBeLessThan(html.indexOf('<body>'));
    expect(html.indexOf('<script>')).toBeLessThan(html.indexOf('src="/src/main.tsx"'));
  });

  it('uses the key the app saves under', () => {
    expect(scripts[0]).toContain(`'${TEXT_KEY}'`);
  });

  it('agrees with the app about every stored value and every page', () => {
    const stored = [null, largeToStored(true), largeToStored(false), '', 'LARGE', 'true'];
    const paths = ['/', '/rules', '/game/ABCD', '/game/ABCD/', '/game/ABCD/tv', '/game/ABCD/tv/', '/dev/gallery'];
    for (const value of stored) {
      for (const pathname of paths) {
        const phone = storage(value === null ? {} : { [TEXT_KEY]: value });
        const expected = root();
        showTextSize(largeText(phone), pathname, expected);
        expect(load(pathname, phone), `${String(value)} at ${pathname}`).toEqual(expected.dataset);
      }
    }
  });

  it('turns it on for a phone that saved it, before the app loads', () => {
    const phone = storage();
    saveLargeText(true, phone);
    expect(load('/game/ABCD', phone)).toEqual({ text: 'large' });
    expect(load('/game/ABCD/tv', phone)).toEqual({});
  });

  it('never throws, storage or no storage', () => {
    expect(load('/game/ABCD', broken)).toEqual({});
    expect(load('/game/ABCD', 'none')).toEqual({});
  });
});
