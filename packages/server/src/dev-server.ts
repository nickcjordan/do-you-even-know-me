// Local WebSocket server: `npm run dev -w @dykm/server`, then ws://localhost:8787?code=ABCD.
// It runs the same handler as the Lambda, with games kept in memory and in .data/games.json.

import { randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { KEY_PARAM } from '@dykm/engine';
import type { ServerMessage } from '@dykm/engine';
import { WebSocket, WebSocketServer, type RawData } from 'ws';
import {
  GoneError,
  handleConnect,
  handleDisconnect,
  handleMessage,
  mayConnect,
  type Deps,
} from './handler.js';
import { MemoryStore } from './memory-store.js';
import { reportBody, reportSubject } from './report.js';
import { secureRandom } from './random.js';
import { engine } from './real-engine.js';

const port = Number(process.env.PORT) || 8787;
const gamesFile = fileURLToPath(new URL('../.data/games.json', import.meta.url));

const sockets = new Map<string, WebSocket>();

function log(line: string): void {
  console.log(`${new Date().toLocaleTimeString('en-US', { hour12: false })} ${line}`);
}

const deps: Deps = {
  store: new MemoryStore({ file: gamesFile }),
  async send(connectionId: string, message: ServerMessage): Promise<void> {
    const socket = sockets.get(connectionId);
    if (!socket || socket.readyState !== WebSocket.OPEN) throw new GoneError(connectionId);
    socket.send(JSON.stringify(message));
  },
  engine,
  now: Date.now,
  random: secureRandom,
  newPlayerId: randomUUID,
  log,
  // "Something broke?" has nobody to email here, so the report is printed as it would be sent.
  async sendReport(report) {
    console.log(`\n--- ${reportSubject(report)} ---\n${reportBody(report)}\n---\n`);
  },
};

function textOf(data: RawData): string {
  if (Array.isArray(data)) return Buffer.concat(data).toString('utf8');
  if (Buffer.isBuffer(data)) return data.toString('utf8');
  return Buffer.from(data).toString('utf8');
}

/** A failure handling one socket event is logged and never takes the server down. */
function run(work: Promise<void>): void {
  work.catch((err: unknown) => console.error('[dev-server]', err));
}

// Set SITE_PASSWORD to try the site's shared password locally. Like the Lambda, a device that
// doesn't give it as ?key= is refused before it connects.
const sitePassword = process.env.SITE_PASSWORD;

const server = new WebSocketServer({
  port,
  verifyClient: ({ req }: { req: { url?: string } }) =>
    mayConnect(sitePassword, new URL(req.url ?? '/', 'ws://localhost').searchParams.get(KEY_PARAM) ?? undefined),
});

server.on('connection', (socket, request) => {
  const connectionId = randomUUID();
  sockets.set(connectionId, socket);

  // Like Empire, the socket is opened with ?code=ABCD. Every message names its game too, and
  // that is what the handler goes by (the Lambda only sees the URL on `$connect`).
  const url = new URL(request.url ?? '/', 'ws://localhost');
  run(handleConnect(deps, connectionId, url.searchParams.get('code')));

  socket.on('message', (data) => run(handleMessage(deps, connectionId, textOf(data))));
  socket.on('close', () => {
    sockets.delete(connectionId);
    run(handleDisconnect(deps, connectionId));
  });
  socket.on('error', (err) => console.error(`[dev-server] socket ${connectionId}:`, err));
});

server.on('listening', () => {
  log(`listening on ws://localhost:${port} (games kept in ${gamesFile})`);
});

server.on('error', (err: NodeJS.ErrnoException) => {
  if (err.code === 'EADDRINUSE') {
    console.error(`[dev-server] Port ${port} is in use. Stop the other server, or set PORT to another port.`);
  } else {
    console.error('[dev-server]', err);
  }
  process.exit(1);
});
