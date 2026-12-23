import { PROTOCOL_VERSION } from '@dykm/engine';
import { describe, expect, it } from 'vitest';
import { NEW_GAME_TRIES, newGames } from './newGame';

/** Hands out the given codes in order, then throws. */
function codes(...list: string[]): () => string {
  let at = 0;
  return () => {
    const code = list[at];
    at += 1;
    if (code === undefined) throw new Error('ran out of codes');
    return code;
  };
}

describe('a new game', () => {
  it('asks the server to make the game, and only that game', () => {
    const games = newGames(codes('AAAA'));
    expect(games.start()).toBe('AAAA');
    expect(games.wants('AAAA')).toBe(true);
    expect(games.says('AAAA')).toEqual({ v: PROTOCOL_VERSION, create: true });
    // Any other code is a link somebody opened.
    expect(games.wants('BBBB')).toBe(false);
    expect(games.says('BBBB')).toEqual({ v: PROTOCOL_VERSION });
  });

  it('says its version and nothing else for a link that was opened', () => {
    const games = newGames(codes());
    expect(games.says('WX2Z')).toEqual({ v: 2 });
    expect('create' in games.says('WX2Z')).toBe(false);
  });

  it('stops asking once the game answers', () => {
    const games = newGames(codes('AAAA'));
    games.start();
    games.found('AAAA');
    expect(games.wants('AAAA')).toBe(false);
    // A later hello (the tab waking up, a reconnect) only opens the game.
    expect(games.says('AAAA')).toEqual({ v: PROTOCOL_VERSION });
  });

  it('keeps asking when some other game answers', () => {
    const games = newGames(codes('AAAA'));
    games.start();
    games.found('BBBB');
    expect(games.wants('AAAA')).toBe(true);
  });

  it('only waits on the latest code', () => {
    const games = newGames(codes('AAAA', 'BBBB'));
    games.start();
    games.start();
    expect(games.wants('AAAA')).toBe(false);
    expect(games.wants('BBBB')).toBe(true);
  });

  it('starts out waiting on nothing, like a page after a refresh', () => {
    const games = newGames(codes());
    expect(games.wants('AAAA')).toBe(false);
    expect(games.another('AAAA')).toBeNull();
  });
});

describe('a code that is taken', () => {
  it('moves on to another code and asks for that one', () => {
    const games = newGames(codes('AAAA', 'BBBB'));
    games.start();
    expect(games.another('AAAA')).toBe('BBBB');
    expect(games.wants('AAAA')).toBe(false);
    expect(games.says('AAAA')).toEqual({ v: PROTOCOL_VERSION });
    expect(games.says('BBBB')).toEqual({ v: PROTOCOL_VERSION, create: true });
  });

  it('never tries the code that was just turned down', () => {
    const games = newGames(codes('AAAA', 'AAAA', 'AAAA', 'CCCC'));
    games.start();
    expect(games.another('AAAA')).toBe('CCCC');
  });

  it('gives the same answer when asked twice about the same code', () => {
    const games = newGames(codes('AAAA', 'BBBB'));
    games.start();
    expect(games.another('AAAA')).toBe('BBBB');
    expect(games.another('AAAA')).toBe('BBBB');
    expect(games.wants('BBBB')).toBe(true);
  });

  it("has nothing to offer a page that wasn't asking for a new game", () => {
    const games = newGames(codes('AAAA'));
    games.start();
    expect(games.another('ZZZZ')).toBeNull();
    expect(games.wants('AAAA')).toBe(true);
  });

  it('stops after a run of taken codes, rather than going round for ever', () => {
    const list = Array.from({ length: NEW_GAME_TRIES }, (_, i) => `AAA${i}`);
    const games = newGames(codes(...list));
    let code: string | null = games.start();
    const tried: string[] = [];
    while (code !== null) {
      tried.push(code);
      code = games.another(code);
    }
    expect(tried).toEqual(list);
    // It has stopped asking, and says so again if asked again.
    const lastTried = list[list.length - 1] as string;
    expect(games.wants(lastTried)).toBe(false);
    expect(games.another(lastTried)).toBeNull();
  });

  it('counts afresh for the next new game', () => {
    const games = newGames(codes('AAAA', 'BBBB', 'CCCC', 'DDDD'));
    games.start();
    games.another('AAAA');
    games.found('BBBB');
    expect(games.start()).toBe('CCCC');
    expect(games.another('CCCC')).toBe('DDDD');
  });
});
