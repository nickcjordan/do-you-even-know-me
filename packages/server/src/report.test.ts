// "Something broke?": a player's note, passed on to whoever looks after the site. The rules
// (who may report, what a note may be, how many a game may send, how many a day may hold), the
// words of the message, the counts in both stores, and the Lambda's way of sending it.

import { PublishCommand } from '@aws-sdk/client-sns';
import { REPORT_NOTE_MAX } from '@dykm/engine';
import type { Game, ServerMessage } from '@dykm/engine';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { DAY_REPORTS_TTL_SECONDS, DynamoStore, GAME_TTL_SECONDS, dayReportsKey, gameKey } from './dynamo-store.js';
import { NO_GAME } from './handler.js';
import { MemoryStore } from './memory-store.js';
import { BAD_CODE, BAD_MESSAGE, MAX_NOTE_TEXT, parseClientMessage } from './messages.js';
import { engine as realEngine } from './real-engine.js';
import {
  MAX_REPORTS_PER_DAY,
  MAX_REPORTS_PER_GAME,
  REPORT_DAY_LIMIT,
  REPORT_EMPTY,
  REPORT_FAILED,
  REPORT_LIMIT,
  REPORT_PLAYERS_ONLY,
  REPORT_TOO_LONG,
  cleanNote,
  reportBody,
  reportDay,
  reportFrom,
  reportSubject,
  stageOf,
  type ProblemReport,
} from './report.js';
import { snsClientFor, snsReports } from './sns-reports.js';
import type { Store } from './store.js';
import { FakeDynamo } from './testing/fake-dynamo.js';
import { createHarness, type Harness } from './testing/harness.js';

const CODE = 'BRKN';
const NOTE = 'The row went blank after I locked my order.';

afterEach(() => {
  vi.restoreAllMocks();
});

/** Ana (the host, player-1) on phone `a`, Ben (player-2) on phone `b`, and `s` only watching. */
async function lobby(h: Harness): Promise<void> {
  await h.newGame('a', CODE);
  await h.say('a', { action: 'join', code: CODE, name: 'Ana' });
  await h.say('b', { action: 'join', code: CODE, name: 'Ben' });
  await h.say('s', { action: 'hello', code: CODE });
  h.clear();
  h.lines.length = 0;
}

async function storedGame(h: Harness): Promise<Game> {
  const game = await h.store.getGame(CODE);
  if (!game) throw new Error(`no game ${CODE}`);
  return game;
}

const sent: ServerMessage = { type: 'reported', code: CODE, ok: true };
const refused = (message: string): ServerMessage => ({ type: 'reported', code: CODE, ok: false, message });

// ---------------------------------------------------------------------------
// Reading the message
// ---------------------------------------------------------------------------

describe('reading a report off the wire', () => {
  const parse = (message: unknown) => parseClientMessage(JSON.stringify(message));

  it('reads the code and the note, and drops anything else', () => {
    expect(parse({ action: 'report', code: 'brkn', note: NOTE, playerId: 'p9', version: 3 })).toEqual({
      ok: true,
      message: { action: 'report', code: CODE, note: NOTE },
    });
  });

  it('leaves the note as typed: what a good note is, is for the handler to say', () => {
    expect(parse({ action: 'report', code: CODE, note: '   ' })).toEqual({
      ok: true,
      message: { action: 'report', code: CODE, note: '   ' },
    });
    const long = 'x'.repeat(MAX_NOTE_TEXT);
    expect(parse({ action: 'report', code: CODE, note: long })).toEqual({
      ok: true,
      message: { action: 'report', code: CODE, note: long },
    });
  });

  it.each([[undefined], [null], [42], [['a note']], [{ text: 'a note' }], ['x'.repeat(MAX_NOTE_TEXT + 1)]])(
    'refuses a note of %j',
    (note) => {
      expect(parse({ action: 'report', code: CODE, note })).toEqual({ ok: false, error: BAD_MESSAGE });
    },
  );

  it('wants a game code, like every message about a game', () => {
    expect(parse({ action: 'report', note: NOTE })).toEqual({ ok: false, error: BAD_CODE });
  });
});

// ---------------------------------------------------------------------------
// The note and the words of the message
// ---------------------------------------------------------------------------

describe('a note', () => {
  it('is trimmed', () => {
    expect(cleanNote(`  \n ${NOTE}\n\n `)).toEqual({ note: NOTE });
  });

  it('has to say something', () => {
    expect(cleanNote('')).toEqual({ error: REPORT_EMPTY });
    expect(cleanNote(' \n\t  ')).toEqual({ error: REPORT_EMPTY });
  });

  it(`can be up to ${REPORT_NOTE_MAX} characters once trimmed, and no more`, () => {
    expect(REPORT_NOTE_MAX).toBe(500);
    expect(cleanNote('a')).toEqual({ note: 'a' });
    expect(cleanNote(`  ${'x'.repeat(500)}  `)).toEqual({ note: 'x'.repeat(500) });
    expect(cleanNote('x'.repeat(501))).toEqual({ error: REPORT_TOO_LONG });
    expect(REPORT_TOO_LONG).toContain('500');
  });

  it('counts an emoji as one character, as a name does', () => {
    expect(cleanNote('😀'.repeat(500))).toEqual({ note: '😀'.repeat(500) });
    expect(cleanNote('😀'.repeat(501))).toEqual({ error: REPORT_TOO_LONG });
  });

  it('keeps its line breaks and loses what can’t be sent as text', () => {
    expect(cleanNote('one\r\ntwo\rthree\nfour\tfive')).toEqual({ note: 'one\ntwo\nthree\nfour\tfive' });
    expect(cleanNote('bell\u0007 and nul\u0000 and half \ud83d of an emoji')).toEqual({
      note: 'bell  and nul  and half \ufffd of an emoji',
    });
  });
});

describe('the message a report becomes', () => {
  const report: ProblemReport = {
    at: Date.UTC(2026, 11, 25, 19, 4, 5, 678),
    code: CODE,
    reporter: 'Ben',
    stage: 'Playing Standard, round 3, phase "guess"',
    version: 87,
    players: 5,
    bots: 0,
    number: 2,
    note: NOTE,
  };

  it('has a subject an email can carry: ASCII, one line, under 100 characters', () => {
    const subject = reportSubject(report);
    expect(subject).toBe('Do You Even Know Me: problem reported in game BRKN');
    expect(subject).toMatch(/^[\x20-\x7e]+$/);
    expect(subject.length).toBeLessThan(100);
    // Whatever turns up as a code, the subject stays one plain line.
    const odd = reportSubject({ ...report, code: 'AB\nCD: é' });
    expect(odd).toBe('Do You Even Know Me: problem reported in game ABCD');
  });

  it('says when, which game, who, where the game was, its version, how many players, and the note', () => {
    expect(reportBody(report)).toBe(
      [
        'Someone playing Do You Even Know Me? tapped "Something broke?" and sent this.',
        '',
        'Time: 2026-12-25 19:04:05 UTC',
        'Game code: BRKN',
        'Reported by: Ben',
        'Game: Playing Standard, round 3, phase "guess"',
        'Game version: 87',
        'Players: 5',
        'Report 2 of the 5 this game can send',
        '',
        'What happened:',
        NOTE,
        '',
        "The game's move log: node tools/game-log.mjs BRKN --live",
      ].join('\n'),
    );
  });

  it('says how many of the players are bots', () => {
    expect(reportBody({ ...report, bots: 1 })).toContain('Players: 5 (1 of them a bot)');
    expect(reportBody({ ...report, bots: 3 })).toContain('Players: 5 (3 of them bots)');
  });
});

describe('a report read off a real game', () => {
  /** A real game of `players`, started. Ids are p1.., names P1... */
  function started(players: number): Game {
    let game = realEngine.createGame(CODE, 1000);
    const act = (by: string | null, command: Parameters<typeof realEngine.applyCommand>[2]): void => {
      const result = realEngine.applyCommand(game, by, command, { now: 2000, random: () => 0.37 });
      if (!result.ok) throw new Error(result.error);
      game = result.game;
    };
    for (let i = 1; i <= players; i++) act(null, { type: 'join', playerId: `p${i}`, name: `P${i}` });
    expect(stageOf(game)).toBe('Lobby');
    act('p1', { type: 'setFirstJudge', playerId: 'p1' });
    act('p1', { type: 'start' });
    return game;
  }

  it('says where the game is', () => {
    expect(stageOf(started(4))).toBe('Playing Standard, round 1, phase "flip"');
    expect(stageOf(started(9))).toBe('Playing Team Play, round 1, phase "flip"');
    expect(stageOf(started(2))).toBe('Playing Head to Head, round 1, phase "lens"');

    const tiebreak = started(4);
    if (tiebreak.play?.mode !== 'standard') throw new Error('not Standard');
    tiebreak.play.round.tiebreak = true;
    tiebreak.play.round.index = 8;
    expect(stageOf(tiebreak)).toBe('Playing Standard, round 9, the tiebreak round, phase "flip"');

    const over = started(4);
    over.status = 'finished';
    expect(stageOf(over)).toBe('Finished (Standard, 1 rounds)');
  });

  it('holds nothing of anyone’s cards: no hand, no deck, and no Lens', () => {
    const game = started(4);
    if (game.play?.mode !== 'standard') throw new Error('not Standard');
    const report = reportFrom(game, 'P2', NOTE, 1, 5000);
    expect(report).toEqual({
      at: 5000,
      code: CODE,
      reporter: 'P2',
      stage: 'Playing Standard, round 1, phase "flip"',
      version: game.version,
      players: 4,
      bots: 0,
      number: 1,
      note: NOTE,
    });
    // Every number in the message is one of its own facts, so no card index can be among them.
    const numbers = reportBody(report).match(/\d+/g) ?? [];
    expect(numbers).toEqual(['1970', '01', '01', '00', '00', '05', '2', '1', String(game.version), '4', '1', '5']);
    expect(game.play.seats.every((seat) => seat.hand.length === 6)).toBe(true);
  });

  it('counts the bots among the players', () => {
    let game = realEngine.createGame(CODE, 1000);
    const act = (by: string | null, command: Parameters<typeof realEngine.applyCommand>[2]): void => {
      const result = realEngine.applyCommand(game, by, command, { now: 2000, random: () => 0.37 });
      if (!result.ok) throw new Error(result.error);
      game = result.game;
    };
    act(null, { type: 'join', playerId: 'p1', name: 'Ana' });
    act('p1', { type: 'addBot' });
    act('p1', { type: 'addBot' });
    expect(reportFrom(game, 'Ana', NOTE, 1, 0)).toMatchObject({ players: 3, bots: 2 });
  });
});

// ---------------------------------------------------------------------------
// The handler's rules
// ---------------------------------------------------------------------------

describe('report', () => {
  it('passes a player’s note on, and tells only that phone it was sent', async () => {
    const h = createHarness();
    await lobby(h);
    h.clock.now = 77_000;
    await h.say('b', { action: 'report', code: CODE, note: `  ${NOTE}\n` });

    expect(h.reports).toEqual([
      { at: 77_000, code: CODE, reporter: 'Ben', stage: 'Lobby', version: 2, players: 2, bots: 0, number: 1, note: NOTE },
    ]);
    expect(h.sent).toEqual([{ to: 'b', message: sent }]);
    expect(h.lines).toEqual([`report ${CODE} by player-2 -> sent (1 of ${MAX_REPORTS_PER_GAME})`]);
  });

  it('is not a move: the game, its version, and its move log stay exactly as they were', async () => {
    const h = createHarness();
    await lobby(h);
    const before = JSON.stringify(await storedGame(h));
    const save = vi.spyOn(h.store, 'saveGame');
    await h.say('a', { action: 'report', code: CODE, note: NOTE });
    await h.say('b', { action: 'report', code: CODE, note: '' });

    expect(JSON.stringify(await storedGame(h))).toBe(before);
    expect(save).not.toHaveBeenCalled();
    // Nobody is sent a view, and the other phones are sent nothing at all.
    expect(h.sent.map((s) => s.message.type)).toEqual(['reported', 'reported']);
    expect(h.inbox('s')).toEqual([]);
    // The next move carries on from the version the game was at.
    await h.say('a', { action: 'act', code: CODE, command: { type: 'rename', name: 'Anna' } });
    expect((await storedGame(h)).version).toBe(3);
    expect((await storedGame(h)).log).toHaveLength(3);
  });

  it('never puts what the player wrote in a log line', async () => {
    const h = createHarness();
    await lobby(h);
    await h.say('a', { action: 'report', code: CODE, note: NOTE });
    await h.say('a', { action: 'report', code: CODE, note: 'x'.repeat(600) });
    expect(h.lines).toHaveLength(2);
    expect(h.lines.join('\n')).not.toContain(NOTE);
    expect(h.lines.join('\n')).not.toContain('xxxx');
  });

  describe('only a player in the game may report', () => {
    it('refuses a device that is only watching', async () => {
      const h = createHarness();
      await lobby(h);
      await h.say('s', { action: 'report', code: CODE, note: NOTE });
      expect(h.inbox('s')).toEqual([refused(REPORT_PLAYERS_ONLY)]);
      expect(h.reports).toEqual([]);
      expect(h.lines).toEqual([`report ${CODE} from s -> refused: ${REPORT_PLAYERS_ONLY}`]);
    });

    it('refuses a device that has never said hello, and stores nothing for it', async () => {
      const h = createHarness();
      await lobby(h);
      await h.say('new', { action: 'report', code: CODE, note: NOTE });
      expect(h.inbox('new')).toEqual([refused(REPORT_PLAYERS_ONLY)]);
      expect(await h.store.findConnection('new')).toBeNull();
      expect(h.reports).toEqual([]);
    });

    it('refuses a player of another game', async () => {
      const h = createHarness();
      await lobby(h);
      await h.newGame('z', 'WXYZ');
      await h.say('z', { action: 'join', code: 'WXYZ', name: 'Zed' });
      h.clear();
      await h.say('z', { action: 'report', code: CODE, note: NOTE });
      expect(h.inbox('z')).toEqual([refused(REPORT_PLAYERS_ONLY)]);
      expect(h.reports).toEqual([]);
      // And it is still in its own game.
      expect((await h.store.findConnection('z'))?.code).toBe('WXYZ');
    });

    it('refuses a player who has left', async () => {
      const h = createHarness();
      await lobby(h);
      await h.say('b', { action: 'act', code: CODE, command: { type: 'leave' } });
      h.clear();
      await h.say('b', { action: 'report', code: CODE, note: NOTE });
      expect(h.inbox('b')).toEqual([refused(REPORT_PLAYERS_ONLY)]);
      expect(h.reports).toEqual([]);
    });

    it('refuses a device that says it is a bot', async () => {
      const h = createHarness({ engine: realEngine });
      await lobby(h);
      await h.say('a', { action: 'act', code: CODE, command: { type: 'addBot' } });
      const bot = (await storedGame(h)).players.find((p) => p.bot === true);
      if (!bot) throw new Error('no bot');
      // No phone can become a bot, so this takes a connection record made by hand.
      await h.store.addConnection({ connectionId: 'x', code: CODE, playerId: bot.id });
      h.clear();
      await h.say('x', { action: 'report', code: CODE, note: NOTE });
      expect(h.inbox('x')).toEqual([refused(REPORT_PLAYERS_ONLY)]);
      expect(h.reports).toEqual([]);
    });

    it('says so when the game is gone', async () => {
      const h = createHarness();
      await h.store.addConnection({ connectionId: 'a', code: CODE, playerId: 'player-1' });
      await h.say('a', { action: 'report', code: CODE, note: NOTE });
      expect(h.inbox('a')).toEqual([refused(NO_GAME)]);
      expect(await h.store.getGame(CODE)).toBeNull();
    });

    it('takes a report from the player a shared phone is showing', async () => {
      const h = createHarness();
      await lobby(h);
      await h.say('a', { action: 'addHeld', code: CODE, name: 'Cleo' });
      await h.say('a', { action: 'claim', code: CODE, playerId: 'player-3' });
      h.clear();
      await h.say('a', { action: 'report', code: CODE, note: NOTE });
      expect(h.reports.map((r) => r.reporter)).toEqual(['Cleo']);
      expect(h.inbox('a')).toEqual([sent]);
    });
  });

  describe('the note has to be 1 to 500 characters once trimmed', () => {
    it.each([
      ['nothing', '', REPORT_EMPTY],
      ['only spaces', '  \n ', REPORT_EMPTY],
      ['501 characters', 'x'.repeat(501), REPORT_TOO_LONG],
    ])('refuses %s, and keeps the game’s place in the count', async (_what, note, reason) => {
      const h = createHarness();
      await lobby(h);
      await h.say('a', { action: 'report', code: CODE, note });
      expect(h.inbox('a')).toEqual([refused(reason)]);
      expect(h.reports).toEqual([]);
      // Every one of the game's reports is still there to send.
      for (let i = 0; i < MAX_REPORTS_PER_GAME; i++) await h.say('a', { action: 'report', code: CODE, note: NOTE });
      expect(h.reports).toHaveLength(MAX_REPORTS_PER_GAME);
    });

    it('takes exactly 500, and 500 with spaces around them', async () => {
      const h = createHarness();
      await lobby(h);
      await h.say('a', { action: 'report', code: CODE, note: `  ${'x'.repeat(500)}  ` });
      expect(h.inbox('a')).toEqual([sent]);
      expect(h.reports[0]?.note).toBe('x'.repeat(500));
    });
  });

  describe(`a game can send ${MAX_REPORTS_PER_GAME} reports`, () => {
    it('refuses the next one, whoever sends it', async () => {
      expect(MAX_REPORTS_PER_GAME).toBe(5);
      const h = createHarness();
      await lobby(h);
      for (let i = 0; i < 3; i++) await h.say('a', { action: 'report', code: CODE, note: `${NOTE} ${i}` });
      for (let i = 3; i < 5; i++) await h.say('b', { action: 'report', code: CODE, note: `${NOTE} ${i}` });
      expect(h.reports.map((r) => r.number)).toEqual([1, 2, 3, 4, 5]);
      h.clear();
      h.lines.length = 0;

      await h.say('a', { action: 'report', code: CODE, note: NOTE });
      await h.say('b', { action: 'report', code: CODE, note: NOTE });
      expect(h.inbox('a')).toEqual([refused(REPORT_LIMIT)]);
      expect(h.inbox('b')).toEqual([refused(REPORT_LIMIT)]);
      expect(h.reports).toHaveLength(5);
      expect(REPORT_LIMIT).toContain('5');
      expect(h.lines).toEqual([
        `report ${CODE} by player-1 -> refused: ${REPORT_LIMIT}`,
        `report ${CODE} by player-2 -> refused: ${REPORT_LIMIT}`,
      ]);
    });

    it('counts each game on its own', async () => {
      const h = createHarness();
      await lobby(h);
      await h.newGame('z', 'WXYZ');
      await h.say('z', { action: 'join', code: 'WXYZ', name: 'Zed' });
      for (let i = 0; i < MAX_REPORTS_PER_GAME; i++) await h.say('a', { action: 'report', code: CODE, note: NOTE });
      h.clear();
      await h.say('z', { action: 'report', code: 'WXYZ', note: NOTE });
      expect(h.inbox('z')).toEqual([{ type: 'reported', code: 'WXYZ', ok: true }]);
      expect(h.reports[h.reports.length - 1]).toMatchObject({ code: 'WXYZ', number: 1 });
    });

    it('holds when every phone reports in the same moment', async () => {
      const h = createHarness();
      await lobby(h);
      await Promise.all(
        Array.from({ length: 12 }, (_, i) => h.say(i % 2 === 0 ? 'a' : 'b', { action: 'report', code: CODE, note: NOTE })),
      );
      expect(h.reports).toHaveLength(MAX_REPORTS_PER_GAME);
      expect(h.reports.map((r) => r.number).sort()).toEqual([1, 2, 3, 4, 5]);
      const answers = h.sent.map((s) => s.message);
      expect(answers.filter((m) => m.type === 'reported' && m.ok)).toHaveLength(MAX_REPORTS_PER_GAME);
      expect(answers.filter((m) => m.type === 'reported' && !m.ok)).toHaveLength(12 - MAX_REPORTS_PER_GAME);
    });
  });

  describe(`every game together can send ${MAX_REPORTS_PER_DAY} reports in a day`, () => {
    const DAY_MS = 24 * 60 * 60 * 1000;
    /** A code for the nth game, and the one phone in it. */
    const codeOf = (n: number): string => `R${String(n).padStart(3, '0')}`;
    const phoneOf = (n: number): string => `phone-${n}`;

    /** Makes the nth game, with one player in it on a phone of its own. */
    async function oneMoreGame(h: Harness, n: number): Promise<void> {
      await h.newGame(phoneOf(n), codeOf(n));
      await h.say(phoneOf(n), { action: 'join', code: codeOf(n), name: `Player ${n}` });
    }

    /** `games` games, each of which sends every report it may. */
    async function fillTheDay(h: Harness, games = MAX_REPORTS_PER_DAY / MAX_REPORTS_PER_GAME): Promise<void> {
      for (let n = 0; n < games; n++) {
        await oneMoreGame(h, n);
        for (let i = 0; i < MAX_REPORTS_PER_GAME; i++) await h.say(phoneOf(n), { action: 'report', code: codeOf(n), note: NOTE });
      }
      h.clear();
      h.lines.length = 0;
    }

    it('refuses the next one, from a game that has sent none, and says to try tomorrow', async () => {
      expect(MAX_REPORTS_PER_DAY).toBe(50);
      const h = createHarness();
      await fillTheDay(h);
      expect(h.reports).toHaveLength(50);

      await oneMoreGame(h, 99);
      h.clear();
      h.lines.length = 0;
      await h.say(phoneOf(99), { action: 'report', code: codeOf(99), note: NOTE });

      expect(h.sent).toEqual([
        { to: phoneOf(99), message: { type: 'reported', code: codeOf(99), ok: false, message: REPORT_DAY_LIMIT } },
      ]);
      expect(REPORT_DAY_LIMIT).toBe('No more reports can be sent today. Please try again tomorrow.');
      expect(h.reports).toHaveLength(50);
      expect(h.lines).toEqual([`report ${codeOf(99)} by player-11 -> refused: ${REPORT_DAY_LIMIT}`]);
    });

    it('is not a move either: the game stays exactly as it was', async () => {
      const h = createHarness();
      await fillTheDay(h);
      await oneMoreGame(h, 99);
      const before = JSON.stringify(await h.store.getGame(codeOf(99)));
      await h.say(phoneOf(99), { action: 'report', code: codeOf(99), note: NOTE });
      expect(JSON.stringify(await h.store.getGame(codeOf(99)))).toBe(before);
    });

    it('gives the game its place back, so tomorrow it still has all five', async () => {
      const h = createHarness();
      await fillTheDay(h);
      await oneMoreGame(h, 99);
      for (let i = 0; i < 3; i++) await h.say(phoneOf(99), { action: 'report', code: codeOf(99), note: NOTE });
      expect(h.reports).toHaveLength(50);

      h.clock.now += DAY_MS;
      for (let i = 0; i < MAX_REPORTS_PER_GAME; i++) await h.say(phoneOf(99), { action: 'report', code: codeOf(99), note: NOTE });
      expect(h.reports.slice(50).map((r) => [r.code, r.number])).toEqual(
        [1, 2, 3, 4, 5].map((number) => [codeOf(99), number]),
      );
    });

    it('starts again at midnight UTC', async () => {
      const h = createHarness();
      h.clock.now = Date.UTC(2026, 11, 25, 23, 59, 58);
      await fillTheDay(h);
      await oneMoreGame(h, 99);
      h.clear();

      h.clock.now = Date.UTC(2026, 11, 25, 23, 59, 59, 999);
      await h.say(phoneOf(99), { action: 'report', code: codeOf(99), note: NOTE });
      h.clock.now = Date.UTC(2026, 11, 26, 0, 0, 0);
      await h.say(phoneOf(99), { action: 'report', code: codeOf(99), note: NOTE });

      expect(h.inbox(phoneOf(99))).toEqual([
        { type: 'reported', code: codeOf(99), ok: false, message: REPORT_DAY_LIMIT },
        { type: 'reported', code: codeOf(99), ok: true },
      ]);
      expect(h.reports).toHaveLength(51);
    });

    it('holds when many games report in the same moment', async () => {
      const h = createHarness();
      const games = 12;
      for (let n = 0; n < games; n++) await oneMoreGame(h, n);
      h.clear();
      await Promise.all(
        Array.from({ length: games * MAX_REPORTS_PER_GAME }, (_, i) =>
          h.say(phoneOf(i % games), { action: 'report', code: codeOf(i % games), note: NOTE }),
        ),
      );
      expect(games * MAX_REPORTS_PER_GAME).toBe(60);
      expect(h.reports).toHaveLength(MAX_REPORTS_PER_DAY);
      const answers = h.sent.map((s) => s.message);
      expect(answers.filter((m) => m.type === 'reported' && m.ok)).toHaveLength(MAX_REPORTS_PER_DAY);
      expect(answers.filter((m) => m.type === 'reported' && !m.ok && m.message === REPORT_DAY_LIMIT)).toHaveLength(10);
    });

    it('counts only reports that were sent: not one a game was refused, and not a note that was no good', async () => {
      const h = createHarness();
      await oneMoreGame(h, 0);
      for (let i = 0; i < MAX_REPORTS_PER_GAME + 4; i++) await h.say(phoneOf(0), { action: 'report', code: codeOf(0), note: NOTE });
      for (let i = 0; i < 4; i++) await h.say(phoneOf(0), { action: 'report', code: codeOf(0), note: '   ' });
      expect(h.reports).toHaveLength(MAX_REPORTS_PER_GAME);

      // The day has had 5, so 45 more go, and then no more.
      for (let n = 1; n <= 9; n++) {
        await oneMoreGame(h, n);
        for (let i = 0; i < MAX_REPORTS_PER_GAME; i++) await h.say(phoneOf(n), { action: 'report', code: codeOf(n), note: NOTE });
      }
      expect(h.reports).toHaveLength(MAX_REPORTS_PER_DAY);
      await oneMoreGame(h, 99);
      h.clear();
      await h.say(phoneOf(99), { action: 'report', code: codeOf(99), note: NOTE });
      expect(h.inbox(phoneOf(99))).toEqual([{ type: 'reported', code: codeOf(99), ok: false, message: REPORT_DAY_LIMIT }]);
    });

    it('doesn’t run the day out of reports by failing to send', async () => {
      const h = createHarness();
      vi.spyOn(console, 'error').mockImplementation(() => undefined);
      await oneMoreGame(h, 0);
      h.reportFails.with = new Error('no route to the topic');
      for (let i = 0; i < MAX_REPORTS_PER_DAY + 10; i++) await h.say(phoneOf(0), { action: 'report', code: codeOf(0), note: NOTE });
      expect(h.reports).toEqual([]);

      h.reportFails.with = null;
      await fillTheDay(h);
      expect(h.reports).toHaveLength(MAX_REPORTS_PER_DAY);
    });

    it('says it didn’t send when the day’s count can’t be kept, sends nothing, and gives the game its place back', async () => {
      const h = createHarness();
      await lobby(h);
      const errors = vi.spyOn(console, 'error').mockImplementation(() => undefined);
      const counting = vi.spyOn(h.store, 'countDayReport').mockRejectedValue(new Error('the table is away'));
      await h.say('a', { action: 'report', code: CODE, note: NOTE });
      expect(h.inbox('a')).toEqual([refused(REPORT_FAILED)]);
      expect(h.reports).toEqual([]);
      expect(errors).toHaveBeenCalledTimes(1);
      expect(String(errors.mock.calls[0]?.[0])).not.toContain(NOTE);

      counting.mockRestore();
      h.clear();
      await h.say('a', { action: 'report', code: CODE, note: NOTE });
      expect(h.inbox('a')).toEqual([sent]);
      expect(h.reports.map((r) => r.number)).toEqual([1]);
    });

    it('still answers the phone when the day’s place can’t be given back', async () => {
      const h = createHarness();
      await lobby(h);
      vi.spyOn(console, 'error').mockImplementation(() => undefined);
      vi.spyOn(h.store, 'uncountDayReport').mockRejectedValue(new Error('the table is away'));
      h.reportFails.with = new Error('no route to the topic');
      await h.say('a', { action: 'report', code: CODE, note: NOTE });
      expect(h.inbox('a')).toEqual([refused(REPORT_FAILED)]);
    });

    it('names a day by its date in UTC', () => {
      expect(reportDay(Date.UTC(2026, 11, 25, 0, 0, 0))).toBe('2026-12-25');
      expect(reportDay(Date.UTC(2026, 11, 25, 23, 59, 59, 999))).toBe('2026-12-25');
      expect(reportDay(Date.UTC(2026, 11, 26, 0, 0, 0))).toBe('2026-12-26');
      expect(reportDay(0)).toBe('1970-01-01');
    });
  });

  describe('when the report can’t be passed on', () => {
    it('tells the phone plainly, logs one error line without the note, and doesn’t count it', async () => {
      const h = createHarness();
      await lobby(h);
      const errors = vi.spyOn(console, 'error').mockImplementation(() => undefined);
      const failure = new Error(`Topic refused: "${NOTE}"\n  at line two`);
      failure.name = 'AuthorizationErrorException';
      h.reportFails.with = failure;

      await h.say('a', { action: 'report', code: CODE, note: NOTE });

      expect(h.inbox('a')).toEqual([refused(REPORT_FAILED)]);
      expect(h.reports).toEqual([]);
      expect(errors).toHaveBeenCalledTimes(1);
      expect(errors.mock.calls[0]).toEqual([
        `[dykm] report for game ${CODE} could not be sent: AuthorizationErrorException: Topic refused: "[the note]" at line two`,
      ]);
      expect(h.lines).toEqual([]);

      // It didn't count: the game still has all of its reports, and the next one is its first.
      h.reportFails.with = null;
      h.clear();
      await h.say('a', { action: 'report', code: CODE, note: NOTE });
      expect(h.inbox('a')).toEqual([sent]);
      expect(h.reports.map((r) => r.number)).toEqual([1]);
    });

    it('doesn’t run a game out of reports by failing', async () => {
      const h = createHarness();
      await lobby(h);
      vi.spyOn(console, 'error').mockImplementation(() => undefined);
      h.reportFails.with = new Error('no route to the topic');
      for (let i = 0; i < MAX_REPORTS_PER_GAME + 3; i++) await h.say('a', { action: 'report', code: CODE, note: NOTE });
      expect(h.inbox('a')).toEqual(Array.from({ length: MAX_REPORTS_PER_GAME + 3 }, () => refused(REPORT_FAILED)));

      h.reportFails.with = null;
      for (let i = 0; i < MAX_REPORTS_PER_GAME; i++) await h.say('a', { action: 'report', code: CODE, note: NOTE });
      expect(h.reports).toHaveLength(MAX_REPORTS_PER_GAME);
    });

    it('says the same when the count itself can’t be kept, and sends nothing', async () => {
      const h = createHarness();
      await lobby(h);
      const errors = vi.spyOn(console, 'error').mockImplementation(() => undefined);
      vi.spyOn(h.store, 'countReport').mockRejectedValue(new Error('the table is away'));
      await h.say('a', { action: 'report', code: CODE, note: NOTE });
      expect(h.inbox('a')).toEqual([refused(REPORT_FAILED)]);
      expect(h.reports).toEqual([]);
      expect(errors).toHaveBeenCalledTimes(1);
      expect(String(errors.mock.calls[0]?.[0])).not.toContain(NOTE);
    });

    it('still answers the phone when the place can’t be given back', async () => {
      const h = createHarness();
      await lobby(h);
      vi.spyOn(console, 'error').mockImplementation(() => undefined);
      vi.spyOn(h.store, 'uncountReport').mockRejectedValue(new Error('the table is away'));
      h.reportFails.with = new Error('no route to the topic');
      await h.say('a', { action: 'report', code: CODE, note: NOTE });
      expect(h.inbox('a')).toEqual([refused(REPORT_FAILED)]);
    });
  });

  it('carries on if the phone has gone before it can be told', async () => {
    const h = createHarness();
    await lobby(h);
    h.gone.add('b');
    await h.say('b', { action: 'report', code: CODE, note: NOTE });
    expect(h.reports).toHaveLength(1);
    expect(await h.store.findConnection('b')).toBeNull();
  });

  it('works during a real game, and says where the game was', async () => {
    const h = createHarness({ engine: realEngine });
    await lobby(h);
    await h.say('c', { action: 'join', code: CODE, name: 'Cy' });
    await h.say('a', { action: 'act', code: CODE, command: { type: 'addBot' } });
    await h.say('a', { action: 'act', code: CODE, command: { type: 'setFirstJudge', playerId: 'player-1' } });
    await h.say('a', { action: 'act', code: CODE, command: { type: 'start' } });
    await h.say('a', { action: 'act', code: CODE, command: { type: 'flip' } });
    const game = await storedGame(h);
    h.clear();

    await h.say('c', { action: 'report', code: CODE, note: NOTE });
    expect(h.sent).toEqual([{ to: 'c', message: sent }]);
    expect(h.reports).toEqual([
      {
        at: h.clock.now,
        code: CODE,
        reporter: 'Cy',
        stage: 'Playing Standard, round 1, phase "lens"',
        version: game.version,
        players: 4,
        bots: 1,
        number: 1,
        note: NOTE,
      },
    ]);
    expect(JSON.stringify(await storedGame(h))).toBe(JSON.stringify(game));
  });
});

// ---------------------------------------------------------------------------
// The count, in both stores
// ---------------------------------------------------------------------------

const stores: [string, () => Store][] = [
  ['MemoryStore', () => new MemoryStore()],
  ['DynamoStore', () => new DynamoStore({ client: new FakeDynamo().client, tableName: 'games' })],
];

describe.each(stores)('the report count on %s', (_name, makeStore) => {
  it('counts up to the most a game may send, then says no', async () => {
    const store = makeStore();
    expect(await store.countReport(CODE, 3)).toBe(1);
    expect(await store.countReport(CODE, 3)).toBe(2);
    expect(await store.countReport(CODE, 3)).toBe(3);
    expect(await store.countReport(CODE, 3)).toBeNull();
    expect(await store.countReport(CODE, 3)).toBeNull();
  });

  it('gives a place back, and never goes below none', async () => {
    const store = makeStore();
    await store.uncountReport(CODE);
    await store.uncountReport(CODE);
    expect(await store.countReport(CODE, 2)).toBe(1);
    expect(await store.countReport(CODE, 2)).toBe(2);
    expect(await store.countReport(CODE, 2)).toBeNull();
    await store.uncountReport(CODE);
    expect(await store.countReport(CODE, 2)).toBe(2);
    expect(await store.countReport(CODE, 2)).toBeNull();
  });

  it('keeps games apart', async () => {
    const store = makeStore();
    expect(await store.countReport('AAAA', 1)).toBe(1);
    expect(await store.countReport('AAAA', 1)).toBeNull();
    expect(await store.countReport('BBBB', 1)).toBe(1);
  });

  it('lets only as many through as there are places when they all come at once', async () => {
    const store = makeStore();
    const counted = await Promise.all(Array.from({ length: 9 }, () => store.countReport(CODE, 5)));
    expect(counted.filter((n) => n !== null).sort()).toEqual([1, 2, 3, 4, 5]);
  });

  it('is nothing to do with the game: saving the game doesn’t touch the count, or the count the game', async () => {
    const store = makeStore();
    const game = realEngine.createGame(CODE, 1000);
    await store.saveGame(game, null);
    expect(await store.countReport(CODE, 2)).toBe(1);
    await store.saveGame({ ...game, version: 1 }, 0);
    expect(await store.countReport(CODE, 2)).toBe(2);
    await store.saveGame({ ...game, version: 2 }, 1);
    expect(await store.countReport(CODE, 2)).toBeNull();
    expect(await store.getGame(CODE)).toEqual({ ...game, version: 2 });
    expect(await store.listConnections(CODE)).toEqual([]);
  });
});

describe.each(stores)('the day’s report count on %s', (_name, makeStore) => {
  const DAY = '2026-12-25';

  it('counts up to the most a day may hold, then says no', async () => {
    const store = makeStore();
    expect(await store.countDayReport(DAY, 3)).toBe(1);
    expect(await store.countDayReport(DAY, 3)).toBe(2);
    expect(await store.countDayReport(DAY, 3)).toBe(3);
    expect(await store.countDayReport(DAY, 3)).toBeNull();
    expect(await store.countDayReport(DAY, 3)).toBeNull();
  });

  it('gives a place back, and never goes below none', async () => {
    const store = makeStore();
    await store.uncountDayReport(DAY);
    await store.uncountDayReport(DAY);
    expect(await store.countDayReport(DAY, 2)).toBe(1);
    expect(await store.countDayReport(DAY, 2)).toBe(2);
    expect(await store.countDayReport(DAY, 2)).toBeNull();
    await store.uncountDayReport(DAY);
    expect(await store.countDayReport(DAY, 2)).toBe(2);
    expect(await store.countDayReport(DAY, 2)).toBeNull();
  });

  it('keeps days apart', async () => {
    const store = makeStore();
    expect(await store.countDayReport('2026-12-25', 1)).toBe(1);
    expect(await store.countDayReport('2026-12-25', 1)).toBeNull();
    expect(await store.countDayReport('2026-12-26', 1)).toBe(1);
  });

  it('lets only as many through as there are places when they all come at once', async () => {
    const store = makeStore();
    const counted = await Promise.all(Array.from({ length: 9 }, () => store.countDayReport(DAY, 5)));
    expect(counted.filter((n) => n !== null).sort()).toEqual([1, 2, 3, 4, 5]);
  });

  it('is kept apart from every game’s own count, and from the games', async () => {
    const store = makeStore();
    const game = realEngine.createGame(CODE, 1000);
    await store.saveGame(game, null);
    expect(await store.countDayReport(DAY, 1)).toBe(1);
    expect(await store.countDayReport(DAY, 1)).toBeNull();
    expect(await store.countReport(CODE, 1)).toBe(1);
    await store.uncountReport(CODE);
    expect(await store.countDayReport(DAY, 1)).toBeNull();
    expect(await store.getGame(CODE)).toEqual(game);
    expect(await store.listConnections(CODE)).toEqual([]);
  });
});

describe('DynamoStore items for the day’s report count', () => {
  const NOW = 1_800_000_000_000;
  const DAY = '2027-01-15';

  it('keeps it at REPORTS#<day> / COUNT, with a 2-day ttl', async () => {
    const db = new FakeDynamo();
    const store = new DynamoStore({ client: db.client, tableName: 'games', now: () => NOW });
    expect(reportDay(NOW)).toBe(DAY);

    await store.countDayReport(DAY, 50);
    await store.countDayReport(DAY, 50);
    expect(dayReportsKey(DAY)).toBe('REPORTS#2027-01-15');
    expect(db.item(dayReportsKey(DAY), 'COUNT')).toEqual({
      pk: dayReportsKey(DAY),
      sk: 'COUNT',
      count: 2,
      ttl: NOW / 1000 + DAY_REPORTS_TTL_SECONDS,
    });
    expect(DAY_REPORTS_TTL_SECONDS).toBe(2 * 24 * 60 * 60);
    expect([...db.items.keys()]).toEqual([`${dayReportsKey(DAY)}|COUNT`]);

    await store.uncountDayReport(DAY);
    expect(db.item(dayReportsKey(DAY), 'COUNT')).toMatchObject({ count: 1 });
  });

  it('makes no item just to give a place back', async () => {
    const db = new FakeDynamo();
    const store = new DynamoStore({ client: db.client, tableName: 'games', now: () => NOW });
    await store.uncountDayReport(DAY);
    expect(db.items.size).toBe(0);
  });

  it('is never listed as a device in a game, whatever the game’s code', async () => {
    const db = new FakeDynamo();
    const store = new DynamoStore({ client: db.client, tableName: 'games', now: () => NOW });
    await store.countDayReport(DAY, 50);
    expect(await store.listConnections('REPO')).toEqual([]);
    expect(await store.getGame('REPO')).toBeNull();
  });

  it('passes on a failure that is not the count being full', async () => {
    const client = { send: vi.fn().mockRejectedValue(new Error('throttled')) };
    const store = new DynamoStore({ client: client as never, tableName: 'games' });
    await expect(store.countDayReport(DAY, 50)).rejects.toThrow('throttled');
    await expect(store.uncountDayReport(DAY)).rejects.toThrow('throttled');
  });
});

describe('DynamoStore items for the report count', () => {
  const NOW = 1_800_000_000_000;

  it('keeps it at GAME#<code> / REPORTS, beside the game and never in it, with a 30-day ttl', async () => {
    const db = new FakeDynamo();
    const store = new DynamoStore({ client: db.client, tableName: 'games', now: () => NOW });
    const game = realEngine.createGame(CODE, NOW);
    await store.saveGame(game, null);
    const state = structuredClone(db.item(gameKey(CODE), 'STATE'));

    await store.countReport(CODE, 5);
    await store.countReport(CODE, 5);
    expect(db.item(gameKey(CODE), 'REPORTS')).toEqual({
      pk: gameKey(CODE),
      sk: 'REPORTS',
      count: 2,
      ttl: NOW / 1000 + GAME_TTL_SECONDS,
    });
    expect(db.item(gameKey(CODE), 'STATE')).toEqual(state);

    await store.uncountReport(CODE);
    expect(db.item(gameKey(CODE), 'REPORTS')).toMatchObject({ count: 1 });
  });

  it('makes no item just to give a place back', async () => {
    const db = new FakeDynamo();
    const store = new DynamoStore({ client: db.client, tableName: 'games', now: () => NOW });
    await store.uncountReport(CODE);
    expect(db.item(gameKey(CODE), 'REPORTS')).toBeUndefined();
  });

  it('passes on a failure that is not the count being full', async () => {
    const client = { send: vi.fn().mockRejectedValue(new Error('throttled')) };
    const store = new DynamoStore({ client: client as never, tableName: 'games' });
    await expect(store.countReport(CODE, 5)).rejects.toThrow('throttled');
    await expect(store.uncountReport(CODE)).rejects.toThrow('throttled');
  });
});

// ---------------------------------------------------------------------------
// The Lambda's way of sending it
// ---------------------------------------------------------------------------

describe('sending a report through the alerts topic', () => {
  const TOPIC = 'arn:aws:sns:us-east-1:123456789012:dykm-alerts';
  const report: ProblemReport = {
    at: Date.UTC(2026, 11, 25, 19, 4, 5),
    code: CODE,
    reporter: 'Ben',
    stage: 'Lobby',
    version: 4,
    players: 3,
    bots: 0,
    number: 1,
    note: NOTE,
  };

  it('publishes the subject and the message to that topic and no other', async () => {
    const send = vi.fn().mockResolvedValue({});
    await snsReports({ client: { send }, topicArn: TOPIC })(report);
    expect(send).toHaveBeenCalledTimes(1);
    const command = send.mock.calls[0]?.[0] as PublishCommand;
    expect(command).toBeInstanceOf(PublishCommand);
    expect(command.input).toEqual({ TopicArn: TOPIC, Subject: reportSubject(report), Message: reportBody(report) });
  });

  it('fails, so the player is told, when the topic can’t be reached', async () => {
    const send = vi.fn().mockRejectedValue(new Error('AuthorizationError'));
    await expect(snsReports({ client: { send }, topicArn: TOPIC })(report)).rejects.toThrow('AuthorizationError');
  });

  it('fails without trying when the function was given no topic', async () => {
    const send = vi.fn();
    await expect(snsReports({ client: { send }, topicArn: undefined })(report)).rejects.toThrow('ALERTS_TOPIC_ARN is not set');
    await expect(snsReports({ client: { send }, topicArn: '' })(report)).rejects.toThrow('ALERTS_TOPIC_ARN is not set');
    expect(send).not.toHaveBeenCalled();
  });

  it('talks to the region the topic is in', async () => {
    expect(await snsClientFor('arn:aws:sns:eu-west-2:123456789012:dykm-alerts').config.region()).toBe('eu-west-2');
    // With no topic there is nothing to send to, and making the client still doesn't throw.
    expect(() => snsClientFor(undefined)).not.toThrow();
  });
});
