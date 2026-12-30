// A handler wired to a memory store and a recording `send`, for tests.

import type { GameView, ServerMessage } from '@dykm/engine';
import { GoneError, handleMessage, type Deps, type Engine } from '../handler.js';
import { MemoryStore } from '../memory-store.js';
import type { ProblemReport } from '../report.js';
import type { Store } from '../store.js';
import { fakeEngine } from './fake-engine.js';

export interface Sent {
  to: string;
  message: ServerMessage;
}

export interface Harness {
  deps: Deps;
  store: Store;
  /** Everything sent so far, in order. */
  sent: Sent[];
  /** Connections that have closed without telling us: a send to one throws `GoneError`. */
  gone: Set<string>;
  /** Connections a send fails for, for some reason other than being closed. */
  unreachable: Set<string>;
  /** The handler's clock. Tests move it by hand. */
  clock: { now: number };
  /** The handler's log lines. */
  lines: string[];
  /** Every "Something broke?" report the handler passed on, in order. */
  reports: ProblemReport[];
  /** Set it, and passing a report on fails with this, as when the alerts topic can't be reached. */
  reportFails: { with: Error | null };
  /** Sends one message from a device, the way the socket would deliver it. */
  say(connectionId: string, message: unknown): Promise<void>;
  /**
   * "New game" from a device, as the home page asks for one: a `hello` with `v: 2` and
   * `create`. It is the one way a game is made, so a test that needs a game starts here.
   */
  newGame(connectionId: string, code: string): Promise<void>;
  /** Messages a device has received, in order. */
  inbox(connectionId: string): ServerMessage[];
  /** The last view a device received. Throws if it never got one. */
  lastView(connectionId: string): GameView;
  /** Forgets everything sent so far, so a test can look at only what one step sends. */
  clear(): void;
}

export function createHarness(options: { store?: Store; engine?: Engine; random?: () => number } = {}): Harness {
  const store = options.store ?? new MemoryStore();
  const sent: Sent[] = [];
  const gone = new Set<string>();
  const unreachable = new Set<string>();
  const clock = { now: 1_000 };
  const lines: string[] = [];
  const reports: ProblemReport[] = [];
  const reportFails: { with: Error | null } = { with: null };
  let players = 0;

  const deps: Deps = {
    store,
    async send(connectionId, message) {
      if (gone.has(connectionId)) throw new GoneError(connectionId);
      if (unreachable.has(connectionId)) throw new Error(`couldn't reach ${connectionId}`);
      // Through JSON, as on the wire, so a later change to the game can't alter what was sent.
      sent.push({ to: connectionId, message: JSON.parse(JSON.stringify(message)) as ServerMessage });
    },
    engine: options.engine ?? fakeEngine,
    now: () => clock.now,
    random: options.random ?? (() => 0),
    newPlayerId: () => `player-${++players}`,
    log: (line) => lines.push(line),
    async sendReport(report) {
      if (reportFails.with) throw reportFails.with;
      reports.push({ ...report });
    },
  };

  const inbox = (connectionId: string): ServerMessage[] =>
    sent.filter((s) => s.to === connectionId).map((s) => s.message);
  const say = (connectionId: string, message: unknown): Promise<void> =>
    handleMessage(deps, connectionId, typeof message === 'string' ? message : JSON.stringify(message));

  return {
    deps,
    store,
    sent,
    gone,
    unreachable,
    clock,
    lines,
    reports,
    reportFails,
    say,
    newGame: (connectionId, code) => say(connectionId, { action: 'hello', code, v: 2, create: true }),
    inbox,
    lastView(connectionId) {
      const views = inbox(connectionId).filter((m) => m.type === 'view');
      const last = views[views.length - 1];
      if (!last) throw new Error(`${connectionId} never got a view`);
      return last.view;
    },
    clear() {
      sent.length = 0;
    },
  };
}
