// The one place that owns the WebSocket for a game.
//
// It connects with ?code=CODE, says `hello` (with the player id this device stored for the
// code), keeps the latest view, and reconnects with backoff. Phones sleep, so it also says
// `hello` again whenever the tab comes back, and drops a socket that has stopped answering.

import { KEY_PARAM } from '@dykm/engine';
import type { ClientMessage, GameView, PlayerId, ServerMessage } from '@dykm/engine';
import { useCallback, useEffect, useRef, useState } from 'react';
import type { ActCommand, ReportResult } from '../game/helpers';
import { clockOffset } from '../game/useCountdown';
import type { Clock } from '../game/useCountdown';
import { newGame } from './newGame';
import { rememberHeld, withHeld } from './heldStore';
import { loadPlayerId, savePlayerId } from './playerStore';
import { PASSWORD_REQUIRED } from './siteKey';

const WS_URL: string = import.meta.env.VITE_WS_URL ?? `ws://${window.location.hostname}:8787`;

const BACKOFF_MS = [500, 1000, 2000, 4000, 8000];
/** Under API Gateway's 10-minute idle limit. */
const PING_EVERY_MS = 4 * 60 * 1000;
/** No answer to a hello or a ping in this long means the socket is dead. */
const REPLY_WITHIN_MS = 8000;
const NOTICE_FOR_MS = 8000;
/**
 * How long a "Something broke?" report waits to hear it was sent. Longer than the server's own
 * 10 seconds, so the server's answer always wins when there is one.
 */
const REPORT_WITHIN_MS = 12_000;
/**
 * A browser can't see why a socket was refused, only that it closed without ever opening. On a
 * site with a password, this many of those in a row, from a device that can still reach the
 * site, is read as the server turning the password down. A password that has already opened a
 * socket on this page is never doubted: after that, a socket that won't open is the network.
 */
const REFUSALS_BEFORE_LOCKED = 2;

/** Whether this device can reach the site right now, which rules out the network. */
async function siteReachable(): Promise<boolean> {
  try {
    const response = await fetch(`${window.location.origin}/favicon.svg`, { method: 'HEAD', cache: 'no-store' });
    return response.ok;
  } catch {
    return false;
  }
}

/** `locked`: the server won't let this device in with the password it gave. Nothing retries. */
export type ConnState = 'connecting' | 'open' | 'reconnecting' | 'locked';

export interface Notice {
  id: number;
  message: string;
}

/**
 * Why the server has no game to show. `none`: nobody has started a game with this code.
 * `taken`: this device asked for a new game with a code that already has one.
 */
export type NoGame = 'none' | 'taken';

export interface GameSocket {
  view: GameView | null;
  conn: ConnState;
  notice: Notice | null;
  dismissNotice: () => void;
  act: (command: ActCommand) => void;
  join: (name: string) => void;
  claim: (playerId: PlayerId) => void;
  /** Set while the server's last answer was that there is no game here for this device. */
  noGame: NoGame | null;
  /** "Add someone on this phone": join another player that this phone holds too. */
  addHeld: (name: string) => void;
  /** "Something broke?": send a note about a problem. Always answers, with how it went. */
  report: (note: string) => Promise<ReportResult>;
  /**
   * The time on the server's clock, as well as this device can tell: its own clock, put right
   * by what the server's read on the latest view. The table's timer is counted down with it.
   */
  serverNow: Clock;
  /**
   * Tells the server the table's time is up. The phone sends this by itself, so unlike `act` it
   * never says anything to the person holding it: not when the phone is offline, and not when
   * the server turns it down (which the server does without an `error`).
   */
  timeUp: () => void;
}

const NOT_CONNECTED = 'You’re not connected right now. Give it a second, then try again.';
const REPORT_NO_ANSWER = 'That didn’t send. Please try again in a moment.';

/**
 * `siteKey` is the site's shared password as this device knows it, if it knows one.
 *
 * `watchOnly` is for a screen that only shows the game (the TV page). It never tells the server
 * which player this device is, even when the device has one stored for the code, so it always
 * gets the spectator's view and never counts as that player being here.
 */
export function useGameSocket(code: string, siteKey?: string, watchOnly = false): GameSocket {
  const [view, setView] = useState<GameView | null>(null);
  const [conn, setConn] = useState<ConnState>('connecting');
  const [notice, setNotice] = useState<Notice | null>(null);
  const [noGame, setNoGame] = useState<NoGame | null>(null);
  const sendRef = useRef<(message: ClientMessage) => boolean>(() => false);
  const noticeSeq = useRef(0);
  // How far ahead of this device's clock the server's is, by the latest view to arrive.
  const offset = useRef(0);
  // The one "Something broke?" report still waiting to hear how it went, if there is one.
  const reportRef = useRef<{ answer: (result: ReportResult) => void; timer: number } | null>(null);

  const answerReport = useCallback((result: ReportResult) => {
    const waiting = reportRef.current;
    if (!waiting) return false;
    reportRef.current = null;
    window.clearTimeout(waiting.timer);
    waiting.answer(result);
    return true;
  }, []);

  const say = useCallback((message: string) => {
    noticeSeq.current += 1;
    setNotice({ id: noticeSeq.current, message });
  }, []);

  useEffect(() => {
    if (!notice) return;
    const timer = window.setTimeout(() => setNotice(null), NOTICE_FOR_MS);
    return () => window.clearTimeout(timer);
  }, [notice]);

  useEffect(() => {
    let socket: WebSocket | null = null;
    let stopped = false;
    let attempt = 0;
    let refusals = 0;
    let proven = false;
    let retryTimer: number | undefined;
    let replyTimer: number | undefined;

    setView(null);
    setConn('connecting');
    setNoGame(null);

    function send(message: ClientMessage): boolean {
      if (!socket || socket.readyState !== WebSocket.OPEN) return false;
      // Every hello carries the list of players this phone holds, when it holds more than one.
      // A page that only watches leaves the list out, or it would make those players look here.
      const holds = message.action === 'hello' && !watchOnly;
      socket.send(JSON.stringify(holds ? withHeld(message) : message));
      return true;
    }

    /** After a hello or a ping, the server should say something. If it doesn't, start over. */
    function expectReply() {
      window.clearTimeout(replyTimer);
      replyTimer = window.setTimeout(() => socket?.close(), REPLY_WITHIN_MS);
    }

    function hello() {
      const playerId = watchOnly ? undefined : loadPlayerId(code);
      // The page's protocol version, and `create` while this device waits for a game it asked
      // for. A page that only watches never asks for a game to be made.
      const says = newGame.says(code);
      const extras = watchOnly ? { v: says.v } : says;
      const sent = send(playerId ? { action: 'hello', code, playerId, ...extras } : { action: 'hello', code, ...extras });
      if (sent) expectReply();
    }

    function retry() {
      setConn('reconnecting');
      const wait = BACKOFF_MS[Math.min(attempt, BACKOFF_MS.length - 1)] ?? 8000;
      attempt += 1;
      retryTimer = window.setTimeout(connect, wait);
    }

    function connect() {
      if (stopped) return;
      window.clearTimeout(retryTimer);
      const key = siteKey ? `&${KEY_PARAM}=${encodeURIComponent(siteKey)}` : '';
      const ws = new WebSocket(`${WS_URL}?code=${encodeURIComponent(code)}${key}`);
      socket = ws;
      let opened = false;
      // Views can arrive out of order, so an older one never replaces a newer one. The first
      // view on a new connection is always taken: it answers our hello, and after a server
      // restart the game it describes may have started its numbering over.
      let first = true;

      ws.onopen = () => {
        if (socket !== ws) return;
        opened = true;
        proven = true;
        refusals = 0;
        attempt = 0;
        setConn('open');
        hello();
      };

      ws.onmessage = (event) => {
        if (socket !== ws) return;
        window.clearTimeout(replyTimer);
        const message = parse(event.data);
        if (!message) return;
        if (message.type === 'view') {
          const next = message.view;
          if (next.code !== code) return;
          // Every view says what the server's clock read when it was sent. A view from a server
          // that doesn't say leaves this device's own clock to stand in.
          offset.current = clockOffset(message.now, Date.now());
          const fresh = first;
          first = false;
          newGame.found(code);
          setNoGame(null);
          // An equal version still applies: presence-only updates reuse the number.
          setView((held) => (!fresh && held && next.version < held.version ? held : next));
        } else if (message.type === 'welcome') {
          if (message.code === code) {
            savePlayerId(code, message.playerId);
            rememberHeld(code, message.playerId);
          }
        } else if (message.type === 'held') {
          if (message.code === code) rememberHeld(code, message.playerId);
        } else if (message.type === 'reported') {
          if (message.code === code) answerReport(message.ok ? { ok: true } : { ok: false, message: message.message });
        } else if (message.type === 'error') {
          // With a report waiting, this is what became of it: a server from before reports
          // answers one this way, and so does the API when it is over its cap. The form shows
          // it, beside the words it is about.
          if (!answerReport({ ok: false, message: message.message })) say(message.message);
        } else if (message.type === 'noGame') {
          if (message.code === code) setNoGame('none');
        } else if (message.type === 'codeTaken') {
          if (message.code !== code) return;
          // Only a page asking for a new game should hear this. Any other just opens the game.
          if (newGame.wants(code)) setNoGame('taken');
          else hello();
        }
      };

      ws.onclose = () => {
        if (socket !== ws) return;
        socket = null;
        window.clearTimeout(replyTimer);
        // The answer to a report can't arrive on a socket that has closed.
        answerReport({ ok: false, message: NOT_CONNECTED });
        if (stopped) return;
        refusals = opened ? 0 : refusals + 1;
        if (PASSWORD_REQUIRED && !proven && refusals >= REFUSALS_BEFORE_LOCKED) {
          void siteReachable().then((reachable) => {
            if (stopped || socket !== null) return;
            if (reachable) setConn('locked');
            else retry();
          });
          return;
        }
        retry();
      };

      ws.onerror = () => ws.close();
    }

    /** The tab is back (or the network is): make sure the view is fresh. */
    function wake() {
      if (stopped || document.visibilityState !== 'visible') return;
      if (socket?.readyState === WebSocket.OPEN) {
        hello();
      } else if (socket?.readyState !== WebSocket.CONNECTING) {
        attempt = 0;
        connect();
      }
    }

    sendRef.current = send;
    connect();
    const pingTimer = window.setInterval(() => {
      if (send({ action: 'ping' })) expectReply();
    }, PING_EVERY_MS);
    document.addEventListener('visibilitychange', wake);
    window.addEventListener('pageshow', wake);
    window.addEventListener('online', wake);

    return () => {
      stopped = true;
      sendRef.current = () => false;
      window.clearTimeout(retryTimer);
      window.clearTimeout(replyTimer);
      window.clearInterval(pingTimer);
      document.removeEventListener('visibilitychange', wake);
      window.removeEventListener('pageshow', wake);
      window.removeEventListener('online', wake);
      socket?.close();
      socket = null;
      answerReport({ ok: false, message: NOT_CONNECTED });
    };
  }, [code, siteKey, say, watchOnly, answerReport]);

  const sendOrSay = useCallback(
    (message: ClientMessage) => {
      if (!sendRef.current(message)) say(NOT_CONNECTED);
    },
    [say],
  );

  const act = useCallback((command: ActCommand) => sendOrSay({ action: 'act', code, command }), [code, sendOrSay]);
  const join = useCallback((name: string) => sendOrSay({ action: 'join', code, name }), [code, sendOrSay]);
  const claim = useCallback(
    (playerId: PlayerId) => sendOrSay({ action: 'claim', code, playerId }),
    [code, sendOrSay],
  );
  const addHeld = useCallback((name: string) => sendOrSay({ action: 'addHeld', code, name }), [code, sendOrSay]);
  const dismissNotice = useCallback(() => setNotice(null), []);
  const serverNow = useCallback(() => Date.now() + offset.current, []);
  const timeUp = useCallback(() => {
    sendRef.current({ action: 'act', code, command: { type: 'timeUp' } });
  }, [code]);

  const report = useCallback(
    (note: string) =>
      new Promise<ReportResult>((resolve) => {
        // One at a time. The form can't send a second while the first is out, so this is only a guard.
        answerReport({ ok: false, message: REPORT_NO_ANSWER });
        if (!sendRef.current({ action: 'report', code, note })) {
          resolve({ ok: false, message: NOT_CONNECTED });
          return;
        }
        const timer = window.setTimeout(() => answerReport({ ok: false, message: REPORT_NO_ANSWER }), REPORT_WITHIN_MS);
        reportRef.current = { answer: resolve, timer };
      }),
    [code, answerReport],
  );

  return { view, conn, notice, dismissNotice, act, join, claim, noGame, addHeld, report, serverNow, timeUp };
}

function parse(data: unknown): ServerMessage | null {
  if (typeof data !== 'string') return null;
  try {
    const message: unknown = JSON.parse(data);
    if (message && typeof message === 'object' && 'type' in message) return message as ServerMessage;
    // API Gateway answers for itself, with no type, when it won't pass a message on: one over the
    // rate cap, or one the server fell over on. The move didn't happen, so say so.
    if (message && typeof message === 'object' && 'message' in message && 'requestId' in message) {
      return { type: 'error', message: 'That one didn’t go through. Try it again.' };
    }
  } catch {
    // not JSON: ignore it
  }
  return null;
}
