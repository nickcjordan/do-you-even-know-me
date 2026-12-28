import { describe, expect, it } from 'vitest';
import { BAD_CODE, BAD_COMMAND, BAD_MESSAGE, normalizeCode, parseClientMessage } from './messages.js';

function parse(message: unknown): ReturnType<typeof parseClientMessage> {
  return parseClientMessage(JSON.stringify(message));
}

function command(value: unknown): unknown {
  const parsed = parse({ action: 'act', code: 'ABCD', command: value });
  if (!parsed.ok) return parsed.error;
  return parsed.message.action === 'act' ? parsed.message.command : parsed.message;
}

describe('normalizeCode', () => {
  it.each([
    ['ABCD', 'ABCD'],
    ['abcd', 'ABCD'],
    ['  q7x2\n', 'Q7X2'],
    ['O0I1', 'O0I1'],
    ['l1lo', 'L1LO'],
  ])('reads %j as %s', (input, code) => {
    expect(normalizeCode(input)).toBe(code);
  });

  it.each([['ABC'], ['ABCDE'], ['AB_D'], ['ÀBCD'], ['AB CD'], [''], [null], [undefined], [1234], [['A', 'B', 'C', 'D']]])(
    'refuses %j',
    (input) => {
      expect(normalizeCode(input)).toBeNull();
    },
  );
});

describe('parseClientMessage', () => {
  it('reads hello with and without a player id', () => {
    expect(parse({ action: 'hello', code: 'abcd' })).toEqual({ ok: true, message: { action: 'hello', code: 'ABCD' } });
    expect(parse({ action: 'hello', code: 'ABCD', playerId: 'p1' })).toEqual({
      ok: true,
      message: { action: 'hello', code: 'ABCD', playerId: 'p1' },
    });
  });

  it('reads the protocol version and a request for a new game from hello', () => {
    expect(parse({ action: 'hello', code: 'ABCD', v: 2 })).toEqual({
      ok: true,
      message: { action: 'hello', code: 'ABCD', v: 2 },
    });
    expect(parse({ action: 'hello', code: 'ABCD', v: 2, create: true, playerId: 'p1' })).toEqual({
      ok: true,
      message: { action: 'hello', code: 'ABCD', playerId: 'p1', v: 2, create: true },
    });
    expect(parse({ action: 'hello', code: 'ABCD', v: 3, create: false })).toEqual({
      ok: true,
      message: { action: 'hello', code: 'ABCD', v: 3 },
    });
  });

  it.each([['2'], [null], [2.5], [-1], [Number.NaN], [[2]], [{ v: 2 }]])('treats a hello v of %j as none', (v) => {
    expect(parse({ action: 'hello', code: 'ABCD', v })).toEqual({ ok: true, message: { action: 'hello', code: 'ABCD' } });
  });

  it.each([['true'], [1], [null], [{}], [false]])('treats a hello create of %j as not asking', (create) => {
    expect(parse({ action: 'hello', code: 'ABCD', v: 2, create })).toEqual({
      ok: true,
      message: { action: 'hello', code: 'ABCD', v: 2 },
    });
  });

  it.each([[null], [''], [7], [{ id: 'p1' }]])('treats a hello player id of %j as none', (playerId) => {
    expect(parse({ action: 'hello', code: 'ABCD', playerId })).toEqual({
      ok: true,
      message: { action: 'hello', code: 'ABCD' },
    });
  });

  it('reads join, claim, and ping', () => {
    expect(parse({ action: 'join', code: 'abcd', name: ' Ana ' })).toEqual({
      ok: true,
      message: { action: 'join', code: 'ABCD', name: ' Ana ' },
    });
    expect(parse({ action: 'claim', code: 'abcd', playerId: 'p1' })).toEqual({
      ok: true,
      message: { action: 'claim', code: 'ABCD', playerId: 'p1' },
    });
    expect(parse({ action: 'ping', code: 'whatever', extra: 1 })).toEqual({ ok: true, message: { action: 'ping' } });
  });

  it('drops fields a message does not have', () => {
    expect(parse({ action: 'join', code: 'ABCD', name: 'Ana', playerId: 'chosen-by-client' })).toEqual({
      ok: true,
      message: { action: 'join', code: 'ABCD', name: 'Ana' },
    });
  });

  it('refuses a bad code on anything that needs one', () => {
    for (const action of ['hello', 'join', 'claim', 'act']) {
      expect(parse({ action, code: 'nope!', name: 'Ana', playerId: 'p1', command: { type: 'start' } })).toEqual({
        ok: false,
        error: BAD_CODE,
      });
    }
  });

  it('refuses a name or id that is far too long', () => {
    expect(parse({ action: 'join', code: 'ABCD', name: 'x'.repeat(201) })).toEqual({ ok: false, error: BAD_MESSAGE });
    expect(parse({ action: 'claim', code: 'ABCD', playerId: 'x'.repeat(201) })).toEqual({ ok: false, error: BAD_MESSAGE });
  });

  it('refuses names that could be mistaken for a built-in', () => {
    expect(command({ type: 'constructor' })).toBe(BAD_COMMAND);
    expect(command({ type: 'toString' })).toBe(BAD_COMMAND);
    expect(command({ type: '__proto__' })).toBe(BAD_COMMAND);
  });
});

describe('commands', () => {
  it.each([
    [{ type: 'rename', name: 'Ana' }],
    [{ type: 'leave' }],
    [{ type: 'kick', playerId: 'p2' }],
    [{ type: 'setOptions', options: {} }],
    [{ type: 'setOptions', options: { casual: true } }],
    [{ type: 'setOptions', options: { casual: false, h2hScoring: 'versus' } }],
    [{ type: 'setFirstJudge', playerId: 'p1' }],
    [{ type: 'setTeams', teams: [['p1', 'p2'], ['p3', 'p4'], [], ['p5']] }],
    [{ type: 'shuffleTeams' }],
    [{ type: 'start' }],
    [{ type: 'flip' }],
    [{ type: 'chooseLens', lens: 0 }],
    [{ type: 'mulligan' }],
    [{ type: 'pick', cards: [12, 299] }],
    [{ type: 'lock', order: [3, 1, 2] }],
    [{ type: 'doubleDown' }],
    [{ type: 'setGuess', order: [] }],
    [{ type: 'setGuess', order: [4, 9, 2], moved: 9 }],
    [{ type: 'submitGuess' }],
    [{ type: 'timeUp' }],
    [{ type: 'reveal', all: true }],
    [{ type: 'reveal', all: false }],
    [{ type: 'nextRound' }],
    [{ type: 'playAgain' }],
    [{ type: 'setRules', rules: {} }],
    [{ type: 'setRules', rules: { handSize: 7 } }],
    [{ type: 'setRules', rules: { guessSeconds: 0 } }],
    [
      {
        type: 'setRules',
        rules: {
          handSize: 7,
          standard: { 4: { cardsEach: 3 }, 5: { cardsEach: 2, turnsEach: 1 } },
          team: { turnsEach: 1 },
          tableBonus: 2,
          doubleDownMultiplier: 3,
          mulliganDraw: 7,
          lensChoices: 3,
          h2h: { rounds: 10 },
        },
      },
    ],
    [{ type: 'resetRules' }],
  ])('reads %j', (value) => {
    expect(command(value)).toEqual(value);
  });

  it.each([
    [{ type: 'join', playerId: 'p9', name: 'Eve' }],
    [{ type: 'rename' }],
    [{ type: 'rename', name: 7 }],
    [{ type: 'kick' }],
    [{ type: 'kick', playerId: '' }],
    [{ type: 'setOptions' }],
    [{ type: 'setOptions', options: { casual: 'yes' } }],
    [{ type: 'setOptions', options: { h2hScoring: 'solo' } }],
    [{ type: 'setOptions', options: [true] }],
    [{ type: 'setTeams', teams: ['p1', 'p2'] }],
    [{ type: 'setTeams', teams: [['p1', 2]] }],
    [{ type: 'chooseLens', lens: '3' }],
    [{ type: 'chooseLens', lens: 1.5 }],
    [{ type: 'chooseLens', lens: -1 }],
    [{ type: 'pick', cards: 12 }],
    [{ type: 'pick', cards: [1, null] }],
    [{ type: 'pick', cards: Array.from({ length: 401 }, (_, i) => i) }],
    [{ type: 'lock' }],
    [{ type: 'setGuess', order: { 0: 1 } }],
    [{ type: 'reveal', all: 'yes' }],
    [{ type: 'setRules' }],
    [{ type: 'setRules', rules: [] }],
    [{ type: 'setRules', rules: 7 }],
    [{ type: 'setRules', rules: { handSize: '7' } }],
    [{ type: 'setRules', rules: { guessSeconds: '60' } }],
    [{ type: 'setRules', rules: { standard: { four: { cardsEach: 2 } } } }],
    [{ type: 'setRules', rules: { h2h: { cards: 3 } } }],
    [{ type: 'setRules', rules: { handSize: 7, deckSize: 500 } }],
    [{ type: 'somethingElse' }],
    [{ type: 5 }],
    [null],
    [['start']],
  ])('refuses %j', (value) => {
    expect(command(value)).toBe(BAD_COMMAND);
  });

  it('keeps only the fields a command has', () => {
    expect(command({ type: 'start', force: true })).toEqual({ type: 'start' });
    expect(command({ type: 'setOptions', options: { casual: true, handSize: 99 } })).toEqual({
      type: 'setOptions',
      options: { casual: true },
    });
    expect(command({ type: 'setRules', rules: { handSize: 7 }, force: true })).toEqual({
      type: 'setRules',
      rules: { handSize: 7 },
    });
    expect(command({ type: 'resetRules', rules: { handSize: 99 } })).toEqual({ type: 'resetRules' });
    // A phone can't say when the time was up. The server's clock decides.
    expect(command({ type: 'timeUp', at: 1, now: 2 })).toEqual({ type: 'timeUp' });
  });

  it('checks the shape of house rules and leaves their size to the engine', () => {
    // Out of range, but a number: the engine refuses it, with a message that says why.
    expect(command({ type: 'setRules', rules: { handSize: 99 } })).toEqual({ type: 'setRules', rules: { handSize: 99 } });
  });
});
