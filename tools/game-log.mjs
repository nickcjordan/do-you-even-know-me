// Prints a stored game's move log: when each move was made, who made it, and what kind of move
// it was. For looking into a "Something broke?" report, which names the game's code.
//
//   node tools/game-log.mjs CODE           the game in the local dev store (packages/server/.data)
//   node tools/game-log.mjs CODE --live    the game in the live DynamoDB table
//
// --live       read the table with your default AWS credentials. It makes one GetItem call and
//              never writes.
// --table NAME the table to read with --live (default dykm-games)
// --region R   its region (default: AWS_REGION, or us-east-1)
// --file PATH  the local store to read without --live (default packages/server/.data/games.json)
//
// It only reads, and it prints no more than the three things above. A move's own details (which
// cards were picked, what order they were put in) stay in the stored game, so a log can be
// pasted into an issue without giving away anyone's hand. It never reads or prints a password.

import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { gunzipSync } from 'node:zlib';

const DEFAULT_FILE = fileURLToPath(new URL('../packages/server/.data/games.json', import.meta.url));
const DEFAULT_TABLE = 'dykm-games';
const DEFAULT_REGION = 'us-east-1';
const USAGE = 'Usage: node tools/game-log.mjs CODE [--live] [--table NAME] [--region REGION] [--file PATH]';

/** Stops with a message. Always a plain line: no stack trace, and nothing from the environment. */
function stop(message) {
  console.error(message);
  process.exit(1);
}

function readArgs(argv) {
  const args = { code: null, live: false, table: DEFAULT_TABLE, region: null, file: DEFAULT_FILE };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--live') args.live = true;
    else if (arg === '--table' || arg === '--region' || arg === '--file') {
      const value = argv[++i];
      if (value === undefined || value.startsWith('--')) stop(`${arg} needs a value.\n${USAGE}`);
      args[arg.slice(2)] = value;
    } else if (arg === '--help' || arg === '-h') {
      console.log(USAGE);
      process.exit(0);
    } else if (arg.startsWith('--')) stop(`Unknown option ${arg}.\n${USAGE}`);
    else if (args.code === null) args.code = arg;
    else stop(`One game at a time.\n${USAGE}`);
  }
  if (args.code === null) stop(USAGE);
  const code = args.code.trim().toUpperCase();
  if (!/^[A-Z0-9]{4}$/.test(code)) stop('That game code doesn’t look right. A code is 4 letters or numbers.');
  return { ...args, code };
}

/** The game from the dev server's file, or null when it isn't there. */
function localGame(code, file) {
  let text;
  try {
    text = readFileSync(file, 'utf8');
  } catch (err) {
    if (err?.code === 'ENOENT') stop(`There is no local store at ${file}. The dev server makes it when a game is first saved.`);
    stop(`Couldn’t read ${file}: ${err?.code ?? err?.name ?? 'unknown error'}`);
  }
  let stored;
  try {
    stored = JSON.parse(text);
  } catch {
    stop(`${file} isn’t readable JSON.`);
  }
  return stored?.games?.[code] ?? null;
}

/** The game from the live table, or null when it isn't there. One read, with the default credentials. */
async function liveGame(code, table, region) {
  const { DynamoDBClient } = await import('@aws-sdk/client-dynamodb');
  const { DynamoDBDocumentClient, GetCommand } = await import('@aws-sdk/lib-dynamodb');
  const client = DynamoDBDocumentClient.from(new DynamoDBClient({ region }));
  let item;
  try {
    ({ Item: item } = await client.send(
      new GetCommand({ TableName: table, Key: { pk: `GAME#${code}`, sk: 'STATE' }, ProjectionExpression: 'gameJsonGz' }),
    ));
  } catch (err) {
    // The error's name says what is wrong (no credentials, no such table, not allowed). Its
    // message can quote account details, so it is left out.
    stop(`Couldn’t read the table ${table} in ${region}: ${err?.name ?? 'unknown error'}`);
  } finally {
    client.destroy();
  }
  if (!item?.gameJsonGz) return null;
  return JSON.parse(gunzipSync(item.gameJsonGz).toString('utf8'));
}

const two = (n) => String(n).padStart(2, '0');

/** 2026-12-25 19:04:05, in UTC, the same as a report's own time. */
function utc(ms) {
  if (typeof ms !== 'number' || !Number.isFinite(ms)) return '(no time)          ';
  const d = new Date(ms);
  return (
    `${d.getUTCFullYear()}-${two(d.getUTCMonth() + 1)}-${two(d.getUTCDate())} ` +
    `${two(d.getUTCHours())}:${two(d.getUTCMinutes())}:${two(d.getUTCSeconds())}`
  );
}

/** A name fit for one column of a terminal: no control characters, and not too long. */
function plain(text) {
  const clean = String(text ?? '').replace(/[\u0000-\u001f\u007f-\u009f]/g, ' ').trim();
  return clean.length > 24 ? `${clean.slice(0, 23)}…` : clean;
}

/**
 * Who made each move, by the name they had at the time. Names come from the log itself (`join`
 * and `rename`), so a player who was later taken out of the game still has one.
 */
function whoMadeEach(game) {
  const names = new Map();
  // A bot never joins by a move of its own, so its name is only in the list of players.
  const seated = new Map((game.players ?? []).map((p) => [p.id, plain(p.name)]));
  return (game.log ?? []).map((entry) => {
    const command = entry?.command ?? {};
    if (command.type === 'join' && typeof command.playerId === 'string') {
      names.set(command.playerId, plain(command.name));
      return names.get(command.playerId) || command.playerId;
    }
    const by = entry?.by ?? null;
    if (by === null) return '(nobody)';
    const who = names.get(by) || seated.get(by) || plain(by);
    if (command.type === 'rename') names.set(by, plain(command.name));
    return who;
  });
}

function print(game, where) {
  const log = Array.isArray(game.log) ? game.log : [];
  const players = Array.isArray(game.players) ? game.players : [];
  const bots = players.filter((p) => p?.bot === true).length;
  console.log(`Game ${game.code} (${where})`);
  console.log(`  Status: ${game.status}${game.play?.mode ? `, ${game.play.mode}` : ''}`);
  console.log(`  Version: ${game.version}`);
  console.log(`  Players: ${players.length}${bots > 0 ? ` (${bots} of them bots)` : ''}`);
  console.log(`  Made: ${utc(game.createdAt)} UTC    Last move: ${utc(game.updatedAt)} UTC`);
  console.log('');
  if (log.length === 0) {
    console.log('No moves yet.');
    return;
  }
  const who = whoMadeEach(game);
  const width = Math.max(3, ...who.map((name) => name.length));
  const count = String(log.length).length;
  console.log(`${'#'.padStart(count)}  ${'Time (UTC)'.padEnd(19)}  ${'Who'.padEnd(width)}  Move`);
  log.forEach((entry, i) => {
    const type = typeof entry?.command?.type === 'string' ? entry.command.type : '(unknown)';
    console.log(`${String(i + 1).padStart(count)}  ${utc(entry?.at)}  ${who[i].padEnd(width)}  ${type}`);
  });
}

const args = readArgs(process.argv.slice(2));
const region = args.region ?? process.env.AWS_REGION ?? process.env.AWS_DEFAULT_REGION ?? DEFAULT_REGION;
const game = args.live ? await liveGame(args.code, args.table, region) : localGame(args.code, args.file);
if (game === null) {
  stop(
    args.live
      ? `No game ${args.code} in the table ${args.table} (${region}). Games are deleted 30 days after their last move.`
      : `No game ${args.code} in ${args.file}. For a game on the live site, add --live.`,
  );
}
print(game, args.live ? `live table ${args.table}` : 'local dev store');
