// A tiny stand-in for @dykm/engine, so the handler's tests don't depend on the real rules.
// It keeps the engine's promises that the handler leans on: it never changes the game it is
// given, a refusal is `{ ok: false, error }`, and every accepted command bumps `version`.

import type { Command, CommandResult, Game, GameView, PlayerId, Rules } from '@dykm/engine';
import type { Engine } from '../handler.js';

const RULES: Rules = {
  handSize: 6,
  standard: { 3: { cardsEach: 2, turnsEach: 3 } },
  team: { teams: 4, minPlayers: 8, minTeamSize: 2, cardsEach: 1, turnsEach: 2 },
  tableBonus: 1,
  doubleDownMultiplier: 2,
  mulliganDraw: 3,
  lensChoices: 2,
  guessSeconds: 60,
  h2h: { rounds: 8, cards: 5, pointsPerRight: 1, perfectFirstGuess: 6, bands: [], maxExtraPairs: 2 },
};

export const FAKE_REFUSAL = "You can't do that right now.";
export const FAKE_HOST_ONLY = 'Only the host can do that.';
export const FAKE_NAME_NEEDED = 'Enter a name.';
export const FAKE_STARTED = 'This game has already started.';

function run(game: Game, by: PlayerId | null, command: Command, ctx: { now: number; random: () => number }): string | null {
  if (command.type === 'join') {
    if (game.status !== 'lobby') return FAKE_STARTED;
    const name = command.name.trim();
    if (name === '') return FAKE_NAME_NEEDED;
    game.players.push({ id: command.playerId, name, joinedAt: ctx.now });
    if (game.hostId === null) game.hostId = command.playerId;
    return null;
  }

  const player = game.players.find((p) => p.id === by);
  if (!player) return "You're not in this game.";

  switch (command.type) {
    case 'rename':
      player.name = command.name;
      return null;
    case 'leave':
      game.players = game.players.filter((p) => p.id !== by);
      if (game.hostId === by) game.hostId = game.players[0]?.id ?? null;
      return null;
    case 'start':
      if (game.hostId !== by) return FAKE_HOST_ONLY;
      game.status = 'playing';
      return null;
    case 'setFirstJudge': {
      // Stands in for anything random: whoever `ctx.random` lands on judges first.
      const picked = game.players[Math.floor(ctx.random() * game.players.length)];
      game.lobby.firstJudge = picked ? picked.id : null;
      return null;
    }
    default:
      return FAKE_REFUSAL;
  }
}

export const fakeEngine: Engine = {
  createGame(code: string, now: number): Game {
    return {
      code,
      version: 0,
      createdAt: now,
      updatedAt: now,
      status: 'lobby',
      hostId: null,
      players: [],
      lobby: { options: { casual: false, h2hScoring: 'together' }, teams: [], firstJudge: null },
      rules: RULES,
      play: null,
      log: [],
    };
  },

  applyCommand(game, by, command, ctx): CommandResult {
    const draft = structuredClone(game);
    const error = run(draft, by, command, ctx);
    if (error !== null) return { ok: false, error };
    draft.version = game.version + 1;
    draft.updatedAt = ctx.now;
    draft.log.push({ at: ctx.now, by, command });
    return { ok: true, game: draft };
  },

  viewFor(game, viewer, connected): GameView {
    const you = viewer !== null && game.players.some((p) => p.id === viewer) ? viewer : null;
    return {
      code: game.code,
      version: game.version,
      status: game.status,
      hostId: game.hostId,
      players: game.players.map((p) => ({ id: p.id, name: p.name, connected: connected.has(p.id) })),
      you: you === null ? null : { id: you, isHost: game.hostId === you },
      lobby: {
        options: game.lobby.options,
        mode: null,
        teams: game.lobby.teams,
        firstJudge: game.lobby.firstJudge,
        startBlockedBy: null,
      },
      rules: game.rules,
      play: null,
    };
  },
};
