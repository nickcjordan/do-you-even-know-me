// The handler with the real rules from @dykm/engine, on both stores. Skipped, with the reason
// in the test's name, while the engine doesn't export what the handler needs.

import type { GameView, StandardPlayView } from '@dykm/engine';
import { describe, expect, it } from 'vitest';
import { DynamoStore } from './dynamo-store.js';
import type { Engine } from './handler.js';
import { MemoryStore } from './memory-store.js';
import type { Store } from './store.js';
import { FakeDynamo } from './testing/fake-dynamo.js';
import { createHarness, type Harness } from './testing/harness.js';

const real = (await import('@dykm/engine')) as unknown as Record<string, unknown>;
const missing = ['createGame', 'applyCommand', 'viewFor'].filter((name) => typeof real[name] !== 'function');
const engine = real as unknown as Engine;
const title =
  missing.length === 0
    ? 'handler with the real engine'
    : `handler with the real engine (SKIPPED: @dykm/engine doesn't export ${missing.join(', ')} yet)`;

const CODE = 'QRST';

const stores: [string, () => Store][] = [
  ['MemoryStore', () => new MemoryStore()],
  ['DynamoStore', () => new DynamoStore({ client: new FakeDynamo().client, tableName: 'games' })],
];

function standard(view: GameView): StandardPlayView {
  if (!view.play || view.play.mode !== 'standard') throw new Error(`expected a Standard game, got ${view.play?.mode}`);
  return view.play;
}

/** Three players in a lobby (Ana hosts) and one device watching. Returns the player ids in join order. */
async function seatThree(h: Harness): Promise<string[]> {
  const ids: string[] = [];
  for (const [device, name] of [['a', 'Ana'], ['b', 'Ben'], ['c', 'Cy']] as const) {
    await h.say(device, { action: 'hello', code: CODE });
    await h.say(device, { action: 'join', code: CODE, name });
    const welcome = h.inbox(device).find((m) => m.type === 'welcome');
    if (!welcome || welcome.type !== 'welcome') throw new Error(`${name} got no welcome`);
    ids.push(welcome.playerId);
  }
  await h.say('s', { action: 'hello', code: CODE });
  return ids;
}

describe.skipIf(missing.length > 0)(title, () => {
  describe.each(stores)('on %s', (_name, makeStore) => {
    it('runs a lobby: join, host, presence, and a refusal in the engine\'s words', async () => {
      const h = createHarness({ store: makeStore(), engine });
      const [ana, ben, cy] = await seatThree(h);

      const view = h.lastView('s');
      expect(view.status).toBe('lobby');
      expect(view.you).toBeNull();
      expect(view.hostId).toBe(ana);
      expect(view.players).toEqual([
        { id: ana, name: 'Ana', connected: true },
        { id: ben, name: 'Ben', connected: true },
        { id: cy, name: 'Cy', connected: true },
      ]);
      expect(view.lobby.mode).toBe('standard');
      expect(h.lastView('b').you).toEqual({ id: ben, isHost: false });

      // Only the host starts the game, and not before picking who judges first.
      h.clear();
      await h.say('b', { action: 'act', code: CODE, command: { type: 'start' } });
      expect(h.sent.map((s) => s.to)).toEqual(['b']);
      expect(h.sent[0]?.message.type).toBe('error');

      h.clear();
      await h.say('a', { action: 'act', code: CODE, command: { type: 'start' } });
      expect(h.sent).toEqual([{ to: 'a', message: { type: 'error', message: view.lobby.startBlockedBy } }]);

      // A name someone already has is the engine's call, and its wording reaches the device.
      h.clear();
      await h.say('s', { action: 'join', code: CODE, name: 'ana' });
      expect(h.sent.map((s) => [s.to, s.message.type])).toEqual([['s', 'error']]);
    });

    it('starts a game and deals each device only its own hand', async () => {
      const h = createHarness({ store: makeStore(), engine, random: Math.random });
      const [ana, ben, cy] = await seatThree(h);

      await h.say('a', { action: 'act', code: CODE, command: { type: 'setFirstJudge', playerId: ben } });
      h.clear();
      await h.say('a', { action: 'act', code: CODE, command: { type: 'start' } });

      // One view each for the start, and nothing else.
      expect(h.sent.map((s) => [s.to, s.message.type]).sort()).toEqual([
        ['a', 'view'],
        ['b', 'view'],
        ['c', 'view'],
        ['s', 'view'],
      ]);

      const hands: number[][] = [];
      for (const [device, id] of [['a', ana], ['b', ben], ['c', cy]] as const) {
        const view = h.lastView(device);
        expect(view.status).toBe('playing');
        expect(view.you?.id).toBe(id);
        const play = standard(view);
        expect(play.round.phase).toBe('flip');
        expect(play.round.judgePlayer).toBe(ben);
        expect(play.you.role).toBe(id === ben ? 'judge' : 'player');
        expect(play.you.hand).toHaveLength(view.rules.handSize);
        hands.push(play.you.hand);
      }
      expect(new Set(hands.flat()).size).toBe(hands.flat().length);

      const watching = standard(h.lastView('s'));
      expect(watching.you.role).toBe('spectator');
      expect(watching.you.hand).toEqual([]);

      // Nothing a device was sent holds the decks or the move log.
      for (const { message } of h.sent) {
        const text = JSON.stringify(message);
        expect(text).not.toContain('"deck"');
        expect(text).not.toContain('"log"');
      }

      // Only the Judge flips the heart token, and the flip reaches everyone.
      h.clear();
      await h.say('a', { action: 'act', code: CODE, command: { type: 'flip' } });
      expect(h.sent.map((s) => [s.to, s.message.type])).toEqual([['a', 'error']]);

      h.clear();
      await h.say('b', { action: 'act', code: CODE, command: { type: 'flip' } });
      expect(h.sent.map((s) => s.to).sort()).toEqual(['a', 'b', 'c', 's']);
      const flips = ['a', 'b', 'c', 's'].map((device) => standard(h.lastView(device)).round.flip);
      expect(['love', 'loathe']).toContain(flips[0]);
      expect(new Set(flips).size).toBe(1);

      // The stored game holds every accepted command, and nothing that was refused.
      const game = await h.store.getGame(CODE);
      expect(game?.log.map((entry) => entry.command.type)).toEqual([
        'join',
        'join',
        'join',
        'setFirstJudge',
        'start',
        'flip',
      ]);
      expect(game?.version).toBe(6);
      expect(h.lastView('s').version).toBe(6);
    });

    it('lets a new phone claim a seat once the game has started', async () => {
      const h = createHarness({ store: makeStore(), engine, random: Math.random });
      const [, ben, cy] = await seatThree(h);
      await h.say('a', { action: 'act', code: CODE, command: { type: 'setFirstJudge', playerId: ben } });
      await h.say('a', { action: 'act', code: CODE, command: { type: 'start' } });

      // Cy's phone dies without a goodbye. The next command finds it gone, everyone sees him
      // offline, and nobody new can join in his place.
      h.gone.add('c');
      await h.say('b', { action: 'act', code: CODE, command: { type: 'flip' } });
      expect(h.lastView('a').players.find((p) => p.id === cy)?.connected).toBe(false);
      expect(await h.store.findConnection('c')).toBeNull();

      h.clear();
      await h.say('c2', { action: 'hello', code: CODE });
      expect(standard(h.lastView('c2')).you.role).toBe('spectator');
      await h.say('c2', { action: 'join', code: CODE, name: 'Cy again' });
      expect(h.inbox('c2').at(-1)?.type).toBe('error');

      // "That's me."
      h.clear();
      await h.say('c2', { action: 'claim', code: CODE, playerId: cy });
      expect(h.inbox('c2')[0]).toEqual({ type: 'welcome', code: CODE, playerId: cy });
      const mine = standard(h.lastView('c2'));
      expect(mine.you.role).toBe('player');
      expect(mine.you.hand).toHaveLength(h.lastView('c2').rules.handSize);
      expect(h.lastView('a').players.find((p) => p.id === cy)?.connected).toBe(true);
    });
  });
});
