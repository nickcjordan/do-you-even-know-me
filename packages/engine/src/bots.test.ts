import { describe, expect, it } from 'vitest';
import { BOT_NAMES, NO_MORE_BOTS } from './bot-seat.js';
import {
  actingNow,
  applyCommand,
  botMove,
  botMoveFromView,
  botOrder,
  botTaste,
  createGame,
  nextBotMove,
  viewFor,
} from './index.js';
import type { BotMove, CardId, Command, Game, GameView, H2HPlay, PlayerId, StandardPlay } from './index.js';
import { seatOf } from './standard.js';
import { Table, nextMove, seeded } from './test-helpers.js';

const nobody = new Set<string>();
const HUMAN = 'p1';

const isBot = (game: Game, id: PlayerId | null): boolean => game.players.some((p) => p.id === id && p.bot === true);
const botIds = (game: Game): PlayerId[] => game.players.filter((p) => p.bot === true).map((p) => p.id);
const view = (game: Game, viewer: PlayerId | null): GameView => viewFor(game, viewer, nobody);

/** A lobby with `people` persons (p1 hosts) and enough bots to make `players` in all. */
function lobbyWithBots(seed: number, players: number, people = 1): Table {
  const t = new Table(seed);
  t.seat(people);
  for (let i = people; i < players; i++) t.do(HUMAN, { type: 'addBot' });
  return t;
}

function started(seed: number, players: number, opts: { people?: number; first?: PlayerId; casual?: boolean; versus?: boolean } = {}): Table {
  const t = lobbyWithBots(seed, players, opts.people ?? 1);
  if (opts.casual) t.do(HUMAN, { type: 'setOptions', options: { casual: true } });
  if (opts.versus) t.do(HUMAN, { type: 'setOptions', options: { h2hScoring: 'versus' } });
  t.do(HUMAN, { type: 'setFirstJudge', playerId: opts.first ?? t.game.players[seed % players]?.id ?? HUMAN });
  t.do(HUMAN, { type: 'start' });
  return t;
}

/** The people who may arrange the table's guess this round. */
function guessers(play: StandardPlay): PlayerId[] {
  return play.round.playingSeats.flatMap((seat) => play.seats[seat]?.members ?? []);
}

/** Checks one bot move against what a bot is allowed to do, before it is applied. */
function checkBotMove(game: Game, move: BotMove): void {
  expect(isBot(game, move.by)).toBe(true);
  // The game is waiting on this bot.
  expect(actingNow(view(game, null))).toContain(move.by);
  const play = game.play;
  if (play === null) throw new Error('a bot moved before the game started');
  const type = move.command.type;
  expect(['flip', 'chooseLens', 'pick', 'lock', 'setGuess', 'submitGuess', 'reveal']).toContain(type);

  if (play.mode === 'h2h') return;
  const round = play.round;
  const flip = round.flip ?? 'love';
  const worth = (card: CardId): number => (flip === 'love' ? botTaste(move.by, card) : -botTaste(move.by, card));

  if (move.command.type === 'setGuess' || move.command.type === 'submitGuess') {
    // Only when no person is among the guessers, and then only the first of them.
    expect(guessers(play).every((id) => isBot(game, id))).toBe(true);
    expect(guessers(play)[0]).toBe(move.by);
  }
  if (move.command.type === 'pick') {
    const seat = play.seats[seatOf(play, move.by) as number];
    if (seat === undefined) throw new Error('a bot with no seat picked');
    // Never for a team with a person on it.
    expect(seat.members.every((id) => isBot(game, id))).toBe(true);
    // The cards it likes most (least, in a Loathe It round).
    const picked = move.command.cards;
    const kept = seat.hand.filter((card) => !picked.includes(card));
    expect(picked).toHaveLength(round.cardsEach);
    for (const card of picked) for (const other of kept) expect(worth(card)).toBeGreaterThan(worth(other));
  }
  if (move.command.type === 'lock' || move.command.type === 'setGuess') {
    // Lowest to highest by its own taste, turned the right way for the flip.
    const order = move.command.order;
    for (let i = 1; i < order.length; i++) expect(worth(order[i] as CardId)).toBeGreaterThan(worth(order[i - 1] as CardId));
  }
}

/** Let the bots move until none has a move, as the server does after every command. */
function runBots(t: Table, dice: () => number): number {
  for (let moves = 0; moves < 200; moves++) {
    const move = nextBotMove(t.game, dice);
    if (move === null) return moves;
    checkBotMove(t.game, move);
    t.do(move.by, move.command);
  }
  throw new Error('the bots never stopped');
}

/** The least a person can do to keep the game moving: no sorting, no tokens, the first of everything. */
function tap(game: Game, by: PlayerId): Command {
  const play = game.play;
  if (play === null) throw new Error('not started');
  if (play.mode === 'h2h') {
    const round = play.round;
    switch (round.phase) {
      case 'lens':
        return { type: 'chooseLens', lens: round.lensOptions[0] as number };
      case 'lock':
        return { type: 'lock', order: round.cards };
      case 'guess':
      case 'second':
        return { type: 'submitGuess' };
      case 'reveal':
        return { type: 'reveal', all: true };
      case 'scored':
        return { type: 'nextRound' };
    }
  }
  const round = play.round;
  switch (round.phase) {
    case 'flip':
      return { type: 'flip' };
    case 'lens':
      return { type: 'chooseLens', lens: round.lensOptions[0] as number };
    case 'pick':
      return { type: 'pick', cards: (play.seats[seatOf(play, by) as number]?.hand ?? []).slice(0, round.cardsEach) };
    case 'lock':
      return { type: 'lock', order: round.row ?? [] };
    case 'guess':
      return { type: 'submitGuess' };
    case 'reveal':
      return { type: 'reveal', all: true };
    case 'scored':
      return { type: 'nextRound' };
  }
}

interface Played {
  byPeople: number;
  byBots: number;
}

/**
 * Play a started game to its end: the bots move whenever they can, and each time they stop a
 * person makes one move. `how` is 'tap' for a person who only taps through, or 'play' for
 * people who sort, move the guess about, and use their tokens.
 */
function playToEnd(t: Table, how: 'tap' | 'play', seed: number): Played {
  const botDice = seeded(seed + 1);
  const peopleDice = seeded(seed + 2);
  const played: Played = { byPeople: 0, byBots: 0 };
  for (let guard = 0; guard < 3000; guard++) {
    played.byBots += runBots(t, botDice);
    if (t.game.status === 'finished') return played;

    // The bots have stopped, so the game is waiting on a person.
    const waiting = actingNow(view(t.game, null)).filter((id) => !isBot(t.game, id));
    expect(waiting.length).toBeGreaterThan(0);

    if (how === 'tap') {
      const by = waiting[0] as PlayerId;
      t.do(by, tap(t.game, by));
    } else {
      // A made-up move from anyone; keep rolling until it is one of the people's.
      let move = nextMove(t.game, peopleDice);
      for (let rolls = 0; move !== null && isBot(t.game, move.by); rolls++) {
        if (rolls > 2000) throw new Error('no move for a person turned up');
        move = nextMove(t.game, peopleDice);
      }
      if (move === null) throw new Error('the game stopped without finishing');
      t.do(move.by, move.command);
    }
    played.byPeople++;
  }
  throw new Error('the game never ended');
}

/** Everything a bot did, from the move log. */
function botCommands(game: Game): Command['type'][] {
  return game.log.filter((entry) => isBot(game, entry.by)).map((entry) => entry.command.type);
}

// ---------------------------------------------------------------------------

describe('adding a bot in the lobby', () => {
  it('seats a bot under the next name on the list, marked as a bot', () => {
    const t = new Table(1);
    t.seat(1);
    t.do(HUMAN, { type: 'addBot' });
    t.do(HUMAN, { type: 'addBot' });
    expect(t.game.players.map((p) => p.name)).toEqual(['P1', BOT_NAMES[0], BOT_NAMES[1]]);
    expect(t.game.players.map((p) => p.bot)).toEqual([undefined, true, true]);
    expect(new Set(t.game.players.map((p) => p.id)).size).toBe(3);
    expect(t.game.log.at(-1)).toEqual({ at: t.now, by: HUMAN, command: { type: 'addBot' } });

    const seen = view(t.game, HUMAN);
    expect(seen.players[0]).toEqual({ id: HUMAN, name: 'P1', connected: false });
    expect('bot' in (seen.players[0] as object)).toBe(false);
    expect(seen.players[1]).toEqual({ id: t.game.players[1]?.id, name: BOT_NAMES[0], connected: false, bot: true });
  });

  it('gives each bot its own id even when the dice repeat', () => {
    let game = createGame('BOTS', 0);
    const ctx = { now: 1, random: () => 0 };
    const act = (by: PlayerId | null, command: Command): void => {
      const result = applyCommand(game, by, command, ctx);
      if (!result.ok) throw new Error(result.error);
      game = result.game;
    };
    act(null, { type: 'join', playerId: 'host', name: 'Ana' });
    for (let i = 0; i < 4; i++) act('host', { type: 'addBot' });
    expect(new Set(game.players.map((p) => p.id)).size).toBe(5);
  });

  it('skips a name someone here already has, and stops when the names run out', () => {
    const t = new Table(2);
    t.do(null, { type: 'join', playerId: HUMAN, name: (BOT_NAMES[0] as string).toUpperCase() });
    t.do(HUMAN, { type: 'addBot' });
    expect(t.game.players[1]?.name).toBe(BOT_NAMES[1]);
    for (let i = 2; i < BOT_NAMES.length; i++) t.do(HUMAN, { type: 'addBot' });
    expect(t.game.players).toHaveLength(BOT_NAMES.length);
    expect(t.refuse(HUMAN, { type: 'addBot' })).toBe(NO_MORE_BOTS);
  });

  it('is for the host, and only before the game starts', () => {
    const t = new Table(3);
    t.seat(2);
    expect(t.refuse('p2', { type: 'addBot' })).toBe('Only the host can do that.');
    expect(t.refuse(null, { type: 'addBot' })).toBe("You're not in this game.");
    t.do(HUMAN, { type: 'setFirstJudge', playerId: 'p2' });
    t.do(HUMAN, { type: 'start' });
    expect(t.refuse(HUMAN, { type: 'addBot' })).toBe("You can't add a bot once the game has started.");
  });

  it('lets the mode follow the player count, bots included', () => {
    const t = new Table(4);
    t.seat(1);
    const modes: (string | null)[] = [];
    for (let i = 0; i < 8; i++) {
      modes.push(view(t.game, HUMAN).lobby.mode);
      if (i < 7) t.do(HUMAN, { type: 'addBot' });
    }
    expect(modes).toEqual([null, 'h2h', 'standard', 'standard', 'standard', 'standard', 'standard', 'team']);
    // In Team Play the bots are dealt onto teams like anyone else.
    expect(t.game.lobby.teams.flat().sort()).toEqual(t.game.players.map((p) => p.id).sort());
    expect(t.game.lobby.teams.every((team) => team.length === 2)).toBe(true);
  });

  it('is removed by the host with kick, and can be picked to judge first', () => {
    const t = lobbyWithBots(5, 3);
    const [first, second] = botIds(t.game) as [PlayerId, PlayerId];
    t.do(HUMAN, { type: 'setFirstJudge', playerId: first });
    expect(view(t.game, HUMAN).lobby.startBlockedBy).toBeNull();
    t.do(HUMAN, { type: 'kick', playerId: first });
    expect(t.game.players.map((p) => p.id)).toEqual([HUMAN, second]);
    expect(t.game.lobby.firstJudge).toBeNull();
    // The name is free again.
    t.do(HUMAN, { type: 'addBot' });
    expect(t.game.players.at(-1)?.name).toBe(BOT_NAMES[0]);
  });

  it('never makes a bot the host', () => {
    const t = new Table(6);
    t.seat(1);
    t.do(HUMAN, { type: 'addBot' });
    t.do(null, { type: 'join', playerId: 'p2', name: 'P2' });
    // The host leaves: the next person hosts, not the bot who was here first.
    t.do(HUMAN, { type: 'leave' });
    expect(t.game.hostId).toBe('p2');
    // The last person leaves: nobody hosts, and whoever joins next does.
    t.do('p2', { type: 'leave' });
    expect(t.game.players.map((p) => p.bot)).toEqual([true]);
    expect(t.game.hostId).toBeNull();
    t.do(null, { type: 'join', playerId: 'p3', name: 'P3' });
    expect(t.game.hostId).toBe('p3');
  });

  it('keeps its bots through "play again"', () => {
    const t = started(7, 2);
    playToEnd(t, 'tap', 7);
    t.do(HUMAN, { type: 'playAgain' });
    expect(t.game.status).toBe('lobby');
    expect(t.game.players.map((p) => p.bot)).toEqual([undefined, true]);
  });
});

describe('a bot’s taste', () => {
  it('is steady, differs from bot to bot, and stays between 0 and 1', () => {
    const cards = Array.from({ length: 300 }, (_, card) => card);
    const a = cards.map((card) => botTaste('bot-a', card));
    expect(cards.map((card) => botTaste('bot-a', card))).toEqual(a);
    expect(cards.map((card) => botTaste('bot-b', card))).not.toEqual(a);
    expect(a.every((score) => score >= 0 && score < 1)).toBe(true);
    // No two cards score the same, so an order never depends on how ties fall.
    expect(new Set(a).size).toBe(a.length);
    // Spread over the whole range, not bunched up.
    expect(a.filter((score) => score < 0.5).length).toBeGreaterThan(110);
    expect(a.filter((score) => score < 0.5).length).toBeLessThan(190);
  });

  it('orders cards the same way every time, and Loathe It turns the order around', () => {
    const cards = [12, 250, 3, 77, 140, 9];
    const love = botOrder('bot-a', cards, 'love');
    expect(botOrder('bot-a', [...cards].reverse(), 'love')).toEqual(love);
    expect(botOrder('bot-a', cards, 'loathe')).toEqual([...love].reverse());
    // Love It: highest is the card it likes most. Loathe It: highest is the card it likes least.
    const liked = [...cards].sort((x, y) => botTaste('bot-a', x) - botTaste('bot-a', y));
    expect(love.at(-1)).toBe(liked.at(-1));
    expect(botOrder('bot-a', cards, 'loathe').at(-1)).toBe(liked[0]);
    // Two cards keep their order whatever else is in the row.
    const pair = love.filter((card) => card === 3 || card === 140);
    expect(botOrder('bot-a', [3, 140, 200, 201], 'love').filter((card) => card === 3 || card === 140)).toEqual(pair);
  });

  it('shows in both kinds of round when a bot is the Judge', () => {
    const flips = new Set<string>();
    for (const seed of [31, 32, 33, 34]) {
      const t = started(seed, 4);
      playToEnd(t, 'tap', seed);
      const play = t.std;
      for (const round of [...play.history, play.round]) {
        if (!isBot(t.game, round.judgePlayer) || round.judgeOrder === null || round.flip === null) continue;
        expect(round.judgeOrder).toEqual(botOrder(round.judgePlayer, round.judgeOrder, round.flip));
        flips.add(round.flip);
      }
    }
    expect([...flips].sort()).toEqual(['loathe', 'love']);
  });
});

describe('a game with bots', () => {
  for (const players of [2, 3, 5, 8]) {
    it(`reaches the end with one person playing and ${players - 1} bot${players === 2 ? '' : 's'}`, () => {
      for (const seed of [100, 101, 102]) {
        const t = started(seed + players, players);
        const played = playToEnd(t, 'play', seed);
        expect(t.game.status).toBe('finished');
        expect(played.byBots).toBeGreaterThan(10);
        // Never a token, and never "Next round".
        const did = new Set(botCommands(t.game));
        for (const type of ['mulligan', 'doubleDown', 'nextRound', 'rename', 'leave', 'start', 'playAgain']) {
          expect(did.has(type as Command['type'])).toBe(false);
        }
      }
    });

    it(`reaches the end with ${players} players when the one person only taps through`, () => {
      for (const seed of [200, 201]) {
        const t = started(seed + players, players);
        const played = playToEnd(t, 'tap', seed);
        expect(t.game.status).toBe('finished');
        expect(played.byPeople).toBeGreaterThan(10);
        expect(played.byBots).toBeGreaterThan(10);
        // The bots' tokens are all still unplayed, and the person's too.
        if (t.game.play?.mode !== 'h2h') {
          expect(t.std.seats.every((seat) => !seat.doubleDownUsed && !seat.mulliganUsed)).toBe(true);
        }
      }
    });
  }

  it('reaches the end under house rules, playing as many cards as the game asks for', () => {
    const games: [number, Command][] = [
      // Standard with 4: three cards each from a hand of eight, one turn as Judge, a bigger bonus.
      [4, { type: 'setRules', rules: { handSize: 8, standard: { 4: { cardsEach: 3, turnsEach: 1 } }, tableBonus: 3, lensChoices: 3 } }],
      // Team Play with 8: two cards a team, one turn each.
      [8, { type: 'setRules', rules: { team: { cardsEach: 2, turnsEach: 1 } } }],
      // Head to Head: a short game.
      [2, { type: 'setRules', rules: { h2h: { rounds: 4 } } }],
    ];
    for (const [players, house] of games) {
      for (const how of ['tap', 'play'] as const) {
        const t = lobbyWithBots(500 + players, players);
        t.do(HUMAN, house);
        t.do(HUMAN, { type: 'setFirstJudge', playerId: HUMAN });
        t.do(HUMAN, { type: 'start' });
        const played = playToEnd(t, how, 500 + players);
        expect(t.game.status).toBe('finished');
        expect(played.byBots).toBeGreaterThan(5);
        // Every bot's pick was exactly as many cards as the round asked for: a pick of any
        // other size is refused, and playToEnd fails on a refused move.
        const picks = t.game.log.filter((entry) => isBot(t.game, entry.by) && entry.command.type === 'pick');
        if (players === 4) {
          expect(picks.length).toBeGreaterThan(0);
          for (const entry of picks) {
            if (entry.command.type === 'pick') expect(entry.command.cards).toHaveLength(3);
          }
        }
      }
    }
  });

  it('reaches the end with two people and bots, casual and not', () => {
    for (const [players, casual] of [[4, false], [6, true], [9, false]] as const) {
      const t = started(300 + players, players, { people: 2, casual });
      playToEnd(t, 'play', 300 + players);
      expect(t.game.status).toBe('finished');
    }
  });

  it('plays Head to Head as the Judge and as the Guesser, Together and Versus', () => {
    for (const versus of [false, true]) {
      const t = started(400, 2, { versus });
      const bot = botIds(t.game)[0] as PlayerId;
      playToEnd(t, 'tap', 400);
      const play = t.h2h;
      const rounds = [...play.history, play.round];
      expect(rounds.some((round) => round.judge === bot)).toBe(true);
      expect(rounds.some((round) => round.guesser === bot)).toBe(true);
      for (const round of rounds) {
        // As the Judge it ranks by taste. As the Guesser its first guess is its own order too.
        if (round.judge === bot) expect(round.judgeOrder).toEqual(botOrder(bot, round.cards, 'love'));
        if (round.guesser === bot) expect(round.firstGuess).toEqual(botOrder(bot, round.cards, 'love'));
        // After a count of none right, its second guess moves every card.
        if (round.guesser === bot && round.firstCount === 0) {
          expect(round.guess.every((card, i) => round.firstGuess?.[i] !== card)).toBe(true);
        }
        if (round.guesser === bot && round.firstCount !== null && round.firstCount > 0 && !round.perfect) {
          expect(round.guess).toEqual(round.firstGuess);
        }
      }
    }
  });

  it('moves every card for a second guess after none right', () => {
    // Force it: the person judges and ranks the row the opposite way to the bot's taste.
    const t = started(401, 2, { first: HUMAN });
    const bot = botIds(t.game)[0] as PlayerId;
    t.do(HUMAN, { type: 'chooseLens', lens: t.h2h.round.lensOptions[0] as number });
    const theirs = botOrder(bot, t.h2h.round.cards, 'love');
    // Turn the bot's order one step: no card is where the bot will put it.
    t.do(HUMAN, { type: 'lock', order: [...theirs.slice(1), theirs[0] as CardId] });
    runBots(t, seeded(1));
    const round = t.h2h.round;
    expect(round.phase).toBe('reveal');
    expect(round.firstCount).toBe(0);
    expect(round.firstGuess).toEqual(theirs);
    expect(round.guess.every((card, i) => theirs[i] !== card)).toBe(true);
    expect([...round.guess].sort()).toEqual([...theirs].sort());
  });

  it('leaves the table’s guess to a person, and takes it only when every guesser is a bot', () => {
    // Three players: the person and two bots. With the person judging, both guessers are bots.
    const t = started(500, 3, { first: HUMAN, casual: true });
    t.do(HUMAN, { type: 'flip' });
    expect(runBots(t, seeded(1))).toBe(2); // two picks
    expect(t.std.round.phase).toBe('lock');
    t.do(HUMAN, { type: 'lock', order: t.std.round.row as CardId[] });
    const before = t.game.log.length;
    runBots(t, seeded(1));
    expect(t.std.round.phase).toBe('reveal');
    const first = guessers(t.std)[0] as PlayerId;
    expect(t.std.round.guess).toEqual(botOrder(first, t.std.round.row as CardId[], t.std.round.flip ?? 'love'));
    const guessing = t.game.log.slice(before);
    expect(guessing.every((entry) => entry.by === first)).toBe(true);
    expect(guessing.at(-1)?.command.type).toBe('submitGuess');

    // Next round a bot judges and the person is a guesser: the bots stop and wait.
    t.do(HUMAN, { type: 'reveal', all: true });
    t.do(HUMAN, { type: 'nextRound' });
    runBots(t, seeded(1));
    expect(t.std.round.phase).toBe('pick');
    t.do(HUMAN, tap(t.game, HUMAN));
    runBots(t, seeded(1));
    expect(t.std.round.phase).toBe('guess');
    expect(t.std.round.guess).toEqual(t.std.round.row);
    expect(nextBotMove(t.game, seeded(1))).toBeNull();
    t.do(HUMAN, { type: 'submitGuess' });
    // The bot Judge shows its order, and then the game waits for a person to tap "Next round".
    runBots(t, seeded(1));
    expect(t.std.round.phase).toBe('scored');
    expect(nextBotMove(t.game, seeded(1))).toBeNull();
    expect(actingNow(view(t.game, null)).some((id) => isBot(t.game, id))).toBe(true);
  });

  it('leaves a team’s pick to the person on the team', () => {
    const t = started(501, 8, { first: HUMAN });
    const play = t.std;
    const mine = play.seats[seatOf(play, HUMAN) as number];
    expect(mine?.members.some((id) => isBot(t.game, id))).toBe(true);
    playToEnd(t, 'tap', 501);
    expect(t.game.status).toBe('finished');
    // Every pick for the person's team was the person's own.
    const picksForMyTeam = t.game.log.filter(
      (entry) => entry.command.type === 'pick' && entry.by !== null && mine?.members.includes(entry.by),
    );
    expect(picksForMyTeam.length).toBeGreaterThan(0);
    expect(picksForMyTeam.every((entry) => entry.by === HUMAN)).toBe(true);
  });

  it('has nothing to do in the lobby, once the game is over, or for a player who is not a bot', () => {
    const lobby = lobbyWithBots(600, 3);
    expect(nextBotMove(lobby.game, seeded(1))).toBeNull();
    const t = started(600, 3, { first: HUMAN });
    expect(botMove(t.game, HUMAN, seeded(1))).toBeNull();
    expect(botMove(t.game, 'nobody', seeded(1))).toBeNull();
    playToEnd(t, 'tap', 600);
    expect(nextBotMove(t.game, seeded(1))).toBeNull();
    for (const id of botIds(t.game)) expect(botMove(t.game, id, seeded(1))).toBeNull();
    // A game with no bots in it is never touched.
    const people = new Table(601);
    people.start(3);
    expect(nextBotMove(people.game, seeded(1))).toBeNull();
  });

  it('replays from its move log like any other game', () => {
    for (const players of [2, 5, 8]) {
      const seed = 700 + players;
      const t = started(seed, players);
      playToEnd(t, 'play', seed);
      const random = seeded(seed);
      let replay: Game = createGame(t.game.code, t.game.createdAt);
      for (const entry of t.game.log) {
        const result = applyCommand(replay, entry.by, entry.command, { now: entry.at, random });
        if (!result.ok) throw new Error(`replay refused ${entry.command.type}: ${result.error}`);
        replay = result.game;
      }
      expect(JSON.stringify(replay)).toBe(JSON.stringify(t.game));
      // And it is the same game after a trip through JSON, as in the database.
      expect(JSON.parse(JSON.stringify(t.game))).toEqual(t.game);
    }
  });
});

// ---------------------------------------------------------------------------
// A bot knows only what a person in its seat would
// ---------------------------------------------------------------------------

function copy(game: Game): Game {
  return JSON.parse(JSON.stringify(game)) as Game;
}

/**
 * The same game with every secret this bot can't see changed: the other hands, the decks, what
 * the others picked before the row is face up, the part of the Judge's order not shown yet, and
 * the Lens cards it wasn't offered.
 */
function withOtherSecrets(game: Game, bot: PlayerId): Game {
  const decoy = copy(game);
  const play = decoy.play as StandardPlay | H2HPlay;
  const round = play.round;
  const isJudge = (play.mode === 'h2h' ? play.round.judge : play.round.judgePlayer) === bot;

  if (play.mode !== 'h2h') {
    const mine = seatOf(play, bot);
    play.seats.forEach((seat, i) => {
      if (i === mine) return;
      const fresh = play.deck.splice(0, seat.hand.length);
      play.deck.push(...seat.hand);
      seat.hand = fresh;
    });
    const r = play.round;
    if (r.row === null) {
      for (const seat of r.playingSeats) {
        const picked = r.picks[seat];
        if (seat === mine || picked === undefined) continue;
        const fresh = play.deck.splice(0, picked.length);
        play.deck.push(...picked);
        r.picks[seat] = fresh;
      }
    } else if (r.phase !== 'scored') {
      // Who played what: pass the other seats' cards around.
      const others = r.playingSeats.filter((seat) => seat !== mine && r.picks[seat] !== undefined);
      const moved = others.map((seat) => r.picks[seat] as CardId[]);
      others.forEach((seat, i) => {
        r.picks[seat] = moved[(i + 1) % moved.length] as CardId[];
      });
    }
    if (!isJudge && r.judgeOrder !== null && r.phase !== 'scored') {
      r.judgeOrder = [...r.judgeOrder.slice(0, r.revealed), ...r.judgeOrder.slice(r.revealed).reverse()];
    }
  } else if (!isJudge && play.round.judgeOrder !== null && play.round.phase !== 'scored') {
    play.round.judgeOrder = [...play.round.judgeOrder].reverse();
  }

  if (!(isJudge && round.phase === 'lens')) {
    round.lensOptions = round.lensOptions.map((lens) => {
      if (lens === round.lens) return lens;
      const fresh = play.lensDeck.shift() as number;
      play.lensDeck.push(lens);
      return fresh;
    });
  }
  play.deck.reverse();
  play.discard.reverse();
  play.lensDeck.reverse();
  play.lensDiscard.reverse();
  return decoy;
}

describe('a bot never sees more than a player in its seat', () => {
  const fixed = (): number => 0.37;

  for (const players of [2, 3, 5, 8]) {
    it(`decides from its own view alone, at every step of a game with ${players} players`, () => {
      const t = started(800 + players, players, { people: players === 5 ? 2 : 1 });
      const botDice = seeded(1);
      const peopleDice = seeded(2);
      let checked = 0;
      let decoys = 0;
      let moves = 0;

      const check = (): void => {
        for (const bot of botIds(t.game)) {
          const fromGame = botMove(t.game, bot, fixed);
          // The brain, handed nothing but the view as a device would receive it.
          const sent = JSON.parse(JSON.stringify(view(t.game, bot))) as GameView;
          expect(fromGame).toEqual(botMoveFromView(sent, fixed));
          // And the same answer when everything it can't see is different.
          const decoy = withOtherSecrets(t.game, bot);
          expect(JSON.stringify(view(decoy, bot))).toBe(JSON.stringify(view(t.game, bot)));
          expect(botMove(decoy, bot, fixed)).toEqual(fromGame);
          if (JSON.stringify(decoy.play) !== JSON.stringify(t.game.play)) decoys++;
          if (fromGame !== null) moves++;
          checked++;
        }
      };

      for (let guard = 0; guard < 3000 && t.game.status !== 'finished'; guard++) {
        check();
        const botsMove = nextBotMove(t.game, botDice);
        if (botsMove !== null) {
          t.do(botsMove.by, botsMove.command);
          continue;
        }
        let move = nextMove(t.game, peopleDice);
        while (move !== null && isBot(t.game, move.by)) move = nextMove(t.game, peopleDice);
        if (move === null) break;
        t.do(move.by, move.command);
      }
      expect(t.game.status).toBe('finished');
      expect(checked).toBeGreaterThan(50);
      expect(decoys).toBeGreaterThan(checked / 2);
      expect(moves).toBeGreaterThan(10);
    });
  }

  it('gets nothing from the brain for a view that is not a player’s turn', () => {
    const t = started(900, 3, { first: HUMAN });
    // The person is the Judge and hasn't flipped: no bot is up.
    for (const bot of botIds(t.game)) expect(botMoveFromView(view(t.game, bot), fixed)).toBeNull();
    // A spectator's view has no "you" at all.
    expect(botMoveFromView(view(t.game, null), fixed)).toBeNull();
  });
});
