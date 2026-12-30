import { describe, expect, it } from 'vitest';
import { GAME_FULL, NO_MORE_RENAMES } from './game.js';
import { MAX_PLAYERS, MAX_RENAMES, applyCommand, createGame, viewFor } from './index.js';
import type { Command, Game } from './index.js';
import { Table, deepFreeze, playOut, seeded } from './test-helpers.js';

const nobody = new Set<string>();

function lobbyOf(game: Game) {
  return viewFor(game, game.hostId, nobody).lobby;
}

describe('createGame', () => {
  it('makes an empty lobby', () => {
    const game = createGame('WXYZ', 42);
    expect(game).toMatchObject({
      code: 'WXYZ',
      version: 0,
      createdAt: 42,
      updatedAt: 42,
      status: 'lobby',
      hostId: null,
      players: [],
      play: null,
      log: [],
    });
    expect(game.lobby).toEqual({ options: { casual: false, h2hScoring: 'together' }, teams: [], firstJudge: null });
  });
});

describe('joining and leaving', () => {
  it('makes the first person to join the host, and keeps join order', () => {
    const t = new Table();
    t.do(null, { type: 'join', playerId: 'a', name: 'Ana' });
    t.do('b', { type: 'join', playerId: 'b', name: 'Ben' });
    expect(t.game.hostId).toBe('a');
    expect(t.game.players.map((p) => p.name)).toEqual(['Ana', 'Ben']);
    expect(t.game.players[0]?.joinedAt).toBe(2000);
    expect(t.game.log[0]).toEqual({ at: 2000, by: 'a', command: { type: 'join', playerId: 'a', name: 'Ana' } });
  });

  it('passes the host on when the host leaves the lobby', () => {
    const t = new Table();
    t.seat(3);
    t.do('p1', { type: 'leave' });
    expect(t.game.hostId).toBe('p2');
    expect(t.game.players.map((p) => p.id)).toEqual(['p2', 'p3']);
    t.do('p2', { type: 'leave' });
    t.do('p3', { type: 'leave' });
    expect(t.game.hostId).toBeNull();
    t.do(null, { type: 'join', playerId: 'z', name: 'Zed' });
    expect(t.game.hostId).toBe('z');
  });

  it('clears the first Judge if that player leaves or is removed', () => {
    const t = new Table();
    t.seat(4);
    t.do('p1', { type: 'setFirstJudge', playerId: 'p3' });
    t.do('p3', { type: 'leave' });
    expect(t.game.lobby.firstJudge).toBeNull();
    t.do('p1', { type: 'setFirstJudge', playerId: 'p2' });
    t.do('p1', { type: 'kick', playerId: 'p2' });
    expect(t.game.lobby.firstJudge).toBeNull();
    expect(t.game.players.map((p) => p.id)).toEqual(['p1', 'p4']);
  });

  it('trims names and checks them: 1 to 20 characters, unique ignoring case', () => {
    const t = new Table();
    t.do(null, { type: 'join', playerId: 'a', name: '  Ana  ' });
    expect(t.game.players[0]?.name).toBe('Ana');
    expect(t.game.log[0]?.command).toEqual({ type: 'join', playerId: 'a', name: 'Ana' });

    expect(t.refuse(null, { type: 'join', playerId: 'b', name: '   ' })).toBe('Enter a name.');
    expect(t.refuse(null, { type: 'join', playerId: 'b', name: '' })).toBe('Enter a name.');
    expect(t.refuse(null, { type: 'join', playerId: 'b', name: 'x'.repeat(21) })).toBe('Names can be up to 20 characters.');
    expect(t.refuse(null, { type: 'join', playerId: 'b', name: ' aNA ' })).toBe('Someone here already has that name.');
    expect(t.refuse(null, { type: 'join', playerId: 'a', name: 'Other' })).toBe("You're already in this game.");
    expect(t.refuse('a', { type: 'join', playerId: 'c', name: 'Other' })).toBe("You're already in this game.");

    t.do(null, { type: 'join', playerId: 'b', name: 'x'.repeat(20) });
    expect(t.game.players[1]?.name).toHaveLength(20);
    // 20 characters, even when a character takes two code units.
    t.do(null, { type: 'join', playerId: 'c', name: '😀'.repeat(20) });
    expect(t.refuse(null, { type: 'join', playerId: 'd', name: '😀'.repeat(21) })).toBe('Names can be up to 20 characters.');
  });

  it('renames with the same checks, and lets you change the case of your own name', () => {
    const t = new Table();
    t.do(null, { type: 'join', playerId: 'a', name: 'Ana' });
    t.do(null, { type: 'join', playerId: 'b', name: 'Ben' });
    expect(t.refuse('b', { type: 'rename', name: 'ANA' })).toBe('Someone here already has that name.');
    expect(t.refuse('b', { type: 'rename', name: ' ' })).toBe('Enter a name.');
    expect(t.refuse('b', { type: 'rename', name: 'y'.repeat(21) })).toBe('Names can be up to 20 characters.');
    t.do('b', { type: 'rename', name: ' BEN ' });
    expect(t.game.players[1]?.name).toBe('BEN');
    expect(t.refuse('nope', { type: 'rename', name: 'Cat' })).toBe("You're not in this game.");
    expect(t.refuse(null, { type: 'rename', name: 'Cat' })).toBe("You're not in this game.");
  });

  it('holds 24 players and turns the next away, until somebody leaves', () => {
    expect(MAX_PLAYERS).toBe(24);
    const t = new Table();
    t.seat(MAX_PLAYERS);
    expect(t.game.players).toHaveLength(MAX_PLAYERS);
    expect(t.refuse(null, { type: 'join', playerId: 'late', name: 'Late' })).toBe(GAME_FULL);
    expect(GAME_FULL).toBe('This game is full. 24 is the most that can play.');
    // A bot is a player too, so the host can't seat one at a full table either.
    expect(t.refuse('p1', { type: 'addBot' })).toBe(GAME_FULL);
    expect(t.game.players).toHaveLength(MAX_PLAYERS);

    t.do('p24', { type: 'leave' });
    t.do(null, { type: 'join', playerId: 'late', name: 'Late' });
    expect(t.game.players).toHaveLength(MAX_PLAYERS);
    expect(t.refuse(null, { type: 'join', playerId: 'later', name: 'Later' })).toBe(GAME_FULL);
  });

  it('counts bots toward a full table', () => {
    const t = new Table();
    t.seat(MAX_PLAYERS - 1);
    t.do('p1', { type: 'addBot' });
    expect(t.game.players).toHaveLength(MAX_PLAYERS);
    expect(t.refuse('p1', { type: 'addBot' })).toBe(GAME_FULL);
    expect(t.refuse(null, { type: 'join', playerId: 'late', name: 'Late' })).toBe(GAME_FULL);
  });

  it('lets a player change their name 10 times in a game and no more', () => {
    expect(MAX_RENAMES).toBe(10);
    const t = new Table();
    t.seat(2);
    for (let i = 1; i <= MAX_RENAMES; i++) t.do('p2', { type: 'rename', name: `Ben ${i}` });
    const moves = t.game.log.length;
    expect(t.refuse('p2', { type: 'rename', name: 'Ben again' })).toBe(NO_MORE_RENAMES);
    expect(NO_MORE_RENAMES).toBe("You've changed your name 10 times, which is the most one game allows.");
    expect(t.game.players[1]?.name).toBe('Ben 10');
    expect(t.game.log).toHaveLength(moves);

    // The count is each player's own, and a name that was refused for another reason isn't counted.
    expect(t.refuse('p1', { type: 'rename', name: 'Ben 10' })).toBe('Someone here already has that name.');
    for (let i = 1; i <= MAX_RENAMES; i++) t.do('p1', { type: 'rename', name: `Ana ${i}` });
    expect(t.refuse('p1', { type: 'rename', name: 'Ana again' })).toBe(NO_MORE_RENAMES);
  });

  it('keeps counting name changes through the game and into the next one', () => {
    const t = new Table();
    t.seat(3);
    for (let i = 1; i < MAX_RENAMES; i++) t.do('p2', { type: 'rename', name: `Ben ${i}` });
    t.do('p1', { type: 'setFirstJudge', playerId: 'p1' });
    t.do('p1', { type: 'start' });
    t.do('p2', { type: 'rename', name: 'Benny' });
    expect(t.refuse('p2', { type: 'rename', name: 'Benjamin' })).toBe(NO_MORE_RENAMES);
    expect(t.std.seats[1]?.name).toBe('Benny');
    // Everything else a player does is as it was.
    expect(t.refuse('p2', { type: 'leave' })).toMatch(/can't leave/);
  });

  it('lets only the host remove a player, and never themselves', () => {
    const t = new Table();
    t.seat(3);
    expect(t.refuse('p2', { type: 'kick', playerId: 'p3' })).toBe('Only the host can do that.');
    expect(t.refuse('p1', { type: 'kick', playerId: 'p1' })).toMatch(/can't remove yourself/);
    expect(t.refuse('p1', { type: 'kick', playerId: 'ghost' })).toBe("That player isn't in this game.");
    t.do('p1', { type: 'kick', playerId: 'p3' });
    expect(t.game.players.map((p) => p.id)).toEqual(['p1', 'p2']);
  });

  it('closes the door once the game starts', () => {
    const t = new Table();
    t.start(3);
    expect(t.refuse(null, { type: 'join', playerId: 'late', name: 'Late' })).toMatch(/already started/);
    expect(t.refuse('p2', { type: 'leave' })).toMatch(/can't leave/);
    expect(t.refuse('p1', { type: 'kick', playerId: 'p2' })).toMatch(/can't remove a player/);
    expect(t.refuse('p1', { type: 'setOptions', options: { casual: true } })).toBe('This game has already started.');
    expect(t.refuse('p1', { type: 'setFirstJudge', playerId: 'p2' })).toBe('This game has already started.');
    expect(t.refuse('p1', { type: 'start' })).toBe('This game has already started.');
  });

  it('lets a player fix their name mid-game, and the seat follows', () => {
    const t = new Table();
    t.start(3);
    t.do('p2', { type: 'rename', name: 'Benny' });
    expect(t.std.seats[1]?.name).toBe('Benny');
    expect(t.game.players[1]?.name).toBe('Benny');
  });
});

describe('host choices', () => {
  it('keeps options to the host and merges partial changes', () => {
    const t = new Table();
    t.seat(2);
    expect(t.refuse('p2', { type: 'setOptions', options: { casual: true } })).toBe('Only the host can do that.');
    t.do('p1', { type: 'setOptions', options: { casual: true } });
    t.do('p1', { type: 'setOptions', options: { h2hScoring: 'versus' } });
    expect(t.game.lobby.options).toEqual({ casual: true, h2hScoring: 'versus' });
    const bad = { type: 'setOptions', options: { h2hScoring: 'sideways' } } as unknown as Command;
    expect(t.refuse('p1', bad)).toBe('Head to Head is scored Together or Versus.');
    const worse = { type: 'setOptions', options: { casual: 'yes' } } as unknown as Command;
    expect(t.refuse('p1', worse)).toBe("Those options don't look right.");
  });

  it("won't start without enough players or a first Judge", () => {
    const t = new Table();
    t.seat(1);
    expect(lobbyOf(t.game).mode).toBeNull();
    expect(lobbyOf(t.game).startBlockedBy).toBe('You need at least 2 players to start.');
    expect(t.refuse('p1', { type: 'start' })).toBe('You need at least 2 players to start.');
    t.do(null, { type: 'join', playerId: 'p2', name: 'P2' });
    t.do(null, { type: 'join', playerId: 'p3', name: 'P3' });
    expect(lobbyOf(t.game).startBlockedBy).toBe('Pick who judges first.');
    expect(t.refuse('p1', { type: 'start' })).toBe('Pick who judges first.');
    expect(t.refuse('p2', { type: 'start' })).toBe('Only the host can do that.');
    expect(t.refuse('p2', { type: 'setFirstJudge', playerId: 'p2' })).toBe('Only the host can do that.');
    expect(t.refuse('p1', { type: 'setFirstJudge', playerId: 'ghost' })).toBe('Pick someone who is in the game.');
    t.do('p1', { type: 'setFirstJudge', playerId: 'p3' });
    expect(lobbyOf(t.game).startBlockedBy).toBeNull();
    t.do('p1', { type: 'start' });
    expect(t.game.status).toBe('playing');
    expect(viewFor(t.game, 'p1', nobody).lobby.startBlockedBy).toBe('This game has already started.');
  });

  it('lets the mode follow the player count', () => {
    const t = new Table();
    const modes: (string | null)[] = [];
    for (let i = 1; i <= 9; i++) {
      t.do(null, { type: 'join', playerId: `p${i}`, name: `P${i}` });
      modes.push(lobbyOf(t.game).mode);
    }
    expect(modes).toEqual([null, 'h2h', 'standard', 'standard', 'standard', 'standard', 'standard', 'team', 'team']);
  });

  it('starts each mode from the lobby', () => {
    const two = new Table();
    two.start(2, { first: 'p2' });
    expect(two.game.play?.mode).toBe('h2h');
    const five = new Table();
    five.start(5);
    expect(five.game.play?.mode).toBe('standard');
    const eight = new Table();
    eight.start(8);
    expect(eight.game.play?.mode).toBe('team');
  });
});

describe('teams in the lobby', () => {
  it('has no teams until there are 8 players, then fills 4 teams evenly as people join', () => {
    const t = new Table();
    t.seat(7);
    expect(t.game.lobby.teams).toEqual([]);
    expect(t.refuse('p1', { type: 'shuffleTeams' })).toMatch(/Team Play, with 8 or more players/);
    expect(t.refuse('p1', { type: 'setTeams', teams: [['p1'], ['p2'], ['p3'], ['p4']] })).toMatch(/Team Play/);

    t.do(null, { type: 'join', playerId: 'p8', name: 'P8' });
    expect(t.game.lobby.teams).toEqual([
      ['p1', 'p5'],
      ['p2', 'p6'],
      ['p3', 'p7'],
      ['p4', 'p8'],
    ]);
    t.do(null, { type: 'join', playerId: 'p9', name: 'P9' });
    t.do(null, { type: 'join', playerId: 'p10', name: 'P10' });
    expect(t.game.lobby.teams.map((team) => team.length)).toEqual([3, 3, 2, 2]);
    expect(lobbyOf(t.game).teams).toEqual(t.game.lobby.teams);
  });

  it('keeps the teams valid when people leave', () => {
    const t = new Table();
    t.seat(9);
    expect(t.game.lobby.teams.map((team) => team.length)).toEqual([3, 2, 2, 2]);
    // p2 is on a team of two. Someone moves over from the biggest team to fill the gap.
    t.do('p2', { type: 'leave' });
    expect(t.game.lobby.teams.map((team) => team.length)).toEqual([2, 2, 2, 2]);
    expect(t.game.lobby.teams.flat().sort()).toEqual(['p1', 'p3', 'p4', 'p5', 'p6', 'p7', 'p8', 'p9']);
    t.do('p1', { type: 'setFirstJudge', playerId: 'p1' });
    expect(lobbyOf(t.game).startBlockedBy).toBeNull();
    // Down to 7: that's Standard, so the teams go away.
    t.do('p9', { type: 'leave' });
    expect(t.game.lobby.teams).toEqual([]);
    expect(lobbyOf(t.game).mode).toBe('standard');
  });

  it('lets the host move people, and checks the teams', () => {
    const t = new Table();
    t.seat(10);
    const ok = [['p1', 'p2', 'p3', 'p4'], ['p5', 'p6'], ['p7', 'p8'], ['p9', 'p10']];
    expect(t.refuse('p2', { type: 'setTeams', teams: ok })).toBe('Only the host can do that.');
    t.do('p1', { type: 'setTeams', teams: ok });
    expect(t.game.lobby.teams).toEqual(ok);

    const tooFew = [['p1', 'p2', 'p3', 'p4', 'p5'], ['p6', 'p7', 'p8'], ['p9', 'p10']];
    expect(t.refuse('p1', { type: 'setTeams', teams: tooFew })).toBe('Team Play needs exactly 4 teams.');
    const missing = [['p1', 'p2', 'p3'], ['p5', 'p6'], ['p7', 'p8'], ['p9', 'p10']];
    expect(t.refuse('p1', { type: 'setTeams', teams: missing })).toBe('Every player needs to be on exactly one team.');
    const twice = [['p1', 'p2', 'p3', 'p4'], ['p5', 'p6', 'p1'], ['p7', 'p8'], ['p9', 'p10']];
    expect(t.refuse('p1', { type: 'setTeams', teams: twice })).toBe('Every player needs to be on exactly one team.');
    const stranger = [['p1', 'p2', 'p3', 'p4'], ['p5', 'p6'], ['p7', 'p8'], ['p9', 'ghost']];
    expect(t.refuse('p1', { type: 'setTeams', teams: stranger })).toBe('Every player needs to be on exactly one team.');
    const lonely = [['p1', 'p2', 'p3', 'p4', 'p5'], ['p6'], ['p7', 'p8'], ['p9', 'p10']];
    expect(t.refuse('p1', { type: 'setTeams', teams: lonely })).toBe('Each team needs 2 or more players.');
    const junk = { type: 'setTeams', teams: 'everyone' } as unknown as Command;
    expect(t.refuse('p1', junk)).toBe("Those teams don't look right.");
    expect(t.game.lobby.teams).toEqual(ok);

    // A newcomer goes to the smallest team, and the host's arrangement is otherwise kept.
    t.do(null, { type: 'join', playerId: 'p11', name: 'P11' });
    expect(t.game.lobby.teams).toEqual([['p1', 'p2', 'p3', 'p4'], ['p5', 'p6', 'p11'], ['p7', 'p8'], ['p9', 'p10']]);
  });

  it('shuffles into even teams using the dice it is given', () => {
    const t = new Table(7);
    t.seat(10);
    expect(t.refuse('p3', { type: 'shuffleTeams' })).toBe('Only the host can do that.');
    t.do('p1', { type: 'shuffleTeams' });
    const first = t.game.lobby.teams;
    expect(first.map((team) => team.length)).toEqual([3, 3, 2, 2]);
    expect(first.flat().sort()).toEqual(t.game.players.map((p) => p.id).sort());

    const again = new Table(7);
    again.seat(10);
    again.do('p1', { type: 'shuffleTeams' });
    expect(again.game.lobby.teams).toEqual(first);
  });
});

describe('applyCommand basics', () => {
  it('never throws and never changes anything for a command it does not understand', () => {
    const game = deepFreeze(createGame('ABCD', 0));
    const ctx = { now: 1, random: seeded(1) };
    const junk: unknown[] = [
      null,
      undefined,
      42,
      'flip',
      [],
      {},
      { type: 7 },
      { type: 'explode' },
      { type: 'join' },
      { type: 'join', playerId: '', name: 'Ana' },
      { type: 'join', playerId: 'a', name: 12 },
      { type: 'pick', cards: 'all of them' },
      { type: 'pick', cards: [1.5] },
      { type: 'lock', order: null },
      { type: 'setGuess' },
      { type: 'chooseLens', lens: '3' },
      { type: 'kick' },
      { type: 'setOptions' },
    ];
    for (const command of junk) {
      const result = applyCommand(game, 'a', command as Command, ctx);
      expect(result.ok).toBe(false);
      if (!result.ok) expect(result.error.length).toBeGreaterThan(0);
    }
    expect(game.version).toBe(0);
    expect(game.log).toEqual([]);
  });

  it('refuses play commands before the game starts, and from people who are not in it', () => {
    const t = new Table();
    t.seat(3);
    expect(t.refuse('p1', { type: 'flip' })).toBe("The game hasn't started yet.");
    expect(t.refuse('p1', { type: 'nextRound' })).toBe("The game hasn't started yet.");
    expect(t.refuse('p1', { type: 'playAgain' })).toBe('You can play again once this game is over.');
    expect(t.refuse('ghost', { type: 'flip' })).toBe("You're not in this game.");
    expect(t.refuse(null, { type: 'start' })).toBe("You're not in this game.");
  });

  it('logs every accepted command with who and when, and keeps only the fields it knows', () => {
    const t = new Table();
    t.seat(3);
    const sneaky = { type: 'setFirstJudge', playerId: 'p2', extra: 'ignored' } as unknown as Command;
    t.do('p1', sneaky);
    expect(t.game.log).toHaveLength(4);
    expect(t.game.log[3]).toEqual({ at: t.now, by: 'p1', command: { type: 'setFirstJudge', playerId: 'p2' } });
    expect(t.game.version).toBe(4);
    expect(t.game.createdAt).toBe(1000);
    expect(t.game.updatedAt).toBe(t.now);
  });
});

describe('playAgain', () => {
  it('goes back to the lobby with the same players, options, and first Judge, and can start again', () => {
    const t = new Table(3);
    t.start(4, { casual: true, first: 'p3' });
    expect(t.refuse('p1', { type: 'playAgain' })).toBe('You can play again once this game is over.');
    playOut(t);
    expect(t.game.status).toBe('finished');
    expect(t.refuse('p2', { type: 'flip' })).toBe('This game is over.');
    expect(t.refuse('p2', { type: 'playAgain' })).toBe('Only the host can do that.');
    const logLength = t.game.log.length;

    t.do('p1', { type: 'playAgain' });
    expect(t.game.status).toBe('lobby');
    expect(t.game.play).toBeNull();
    expect(t.game.players.map((p) => p.id)).toEqual(['p1', 'p2', 'p3', 'p4']);
    expect(t.game.hostId).toBe('p1');
    expect(t.game.lobby.options.casual).toBe(true);
    expect(t.game.lobby.firstJudge).toBe('p3');
    expect(t.game.log).toHaveLength(logLength + 1);

    // The lobby works again: someone new can join, and the host can start.
    t.do(null, { type: 'join', playerId: 'p5', name: 'P5' });
    t.do('p1', { type: 'start' });
    expect(t.game.status).toBe('playing');
    expect(t.std.seats).toHaveLength(5);
    expect(t.std.seats.every((seat) => seat.score === 0 && seat.hand.length === 6)).toBe(true);
    expect(t.std.round.index).toBe(0);
  });

  it('keeps the teams for a Team Play rematch', () => {
    const t = new Table(5);
    t.seat(9);
    const teams = [['p1', 'p9', 'p5'], ['p2', 'p6'], ['p3', 'p7'], ['p4', 'p8']];
    t.do('p1', { type: 'setTeams', teams });
    t.do('p1', { type: 'setFirstJudge', playerId: 'p6' });
    t.do('p1', { type: 'start' });
    playOut(t);
    t.do('p1', { type: 'playAgain' });
    expect(t.game.lobby.teams).toEqual(teams);
  });
});
