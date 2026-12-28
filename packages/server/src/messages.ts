// Reads what a device sent. Everything arriving on the socket is untrusted text, so this is
// where it gets checked for shape before the handler or the engine sees it. Only shape is
// checked here (a name is a string, an order is a list of card numbers). Whether a move is
// allowed is the engine's call.

import { CODE_LENGTH, readRulesPatch, type ClientMessage, type Command, type Options } from '@dykm/engine';

export type ActCommand = Exclude<Command, { type: 'join' }>;

export type ParsedMessage = { ok: true; message: ClientMessage } | { ok: false; error: string };

export const BAD_MESSAGE = "Couldn't read that message.";
export const BAD_CODE = `That game code doesn't look right. A code is ${CODE_LENGTH} letters or numbers.`;
export const BAD_COMMAND = "Couldn't read that move.";

/** Longest name or id accepted off the wire. The engine decides what a good name is. */
const MAX_TEXT = 200;
/** Longest list of cards accepted off the wire. The main deck has 300. */
const MAX_LIST = 400;
/** The most players one phone can say it holds. */
export const MAX_HELD = 24;
/**
 * Longest "Something broke?" note accepted off the wire. Well over what a note may be, so the
 * handler can turn a long one down in its own words. Past this it isn't from the form at all.
 */
export const MAX_NOTE_TEXT = 4000;

const CODE_PATTERN = new RegExp(`^[A-Z0-9]{${CODE_LENGTH}}$`);

/**
 * Upper-cases and checks a game code. New codes avoid look-alike characters (see CODE_ALPHABET),
 * but any letter or digit is accepted here, because a link made before that rule may hold them.
 * Returns null when the input can't be a code.
 */
export function normalizeCode(input: unknown): string | null {
  if (typeof input !== 'string') return null;
  const code = input.trim().toUpperCase();
  return CODE_PATTERN.test(code) ? code : null;
}

type Raw = Record<string, unknown>;

function isRecord(value: unknown): value is Raw {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function text(value: unknown): string | null {
  return typeof value === 'string' && value.length <= MAX_TEXT ? value : null;
}

function id(value: unknown): string | null {
  const s = text(value);
  return s !== null && s.length > 0 ? s : null;
}

/**
 * The players a phone says it holds. Anything that isn't an id is skipped, a repeat counts
 * once, and no list (or an empty one) is null: the phone holds only the player it is showing.
 */
function heldList(value: unknown): string[] | null {
  if (!Array.isArray(value)) return null;
  const out: string[] = [];
  for (const item of value) {
    const s = id(item);
    if (s !== null && !out.includes(s) && out.length < MAX_HELD) out.push(s);
  }
  return out.length === 0 ? null : out;
}

function index(value: unknown): number | null {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 ? value : null;
}

function indexList(value: unknown): number[] | null {
  if (!Array.isArray(value) || value.length > MAX_LIST) return null;
  const out: number[] = [];
  for (const item of value) {
    const n = index(item);
    if (n === null) return null;
    out.push(n);
  }
  return out;
}

function idLists(value: unknown): string[][] | null {
  if (!Array.isArray(value) || value.length > MAX_LIST) return null;
  const out: string[][] = [];
  for (const list of value) {
    if (!Array.isArray(list) || list.length > MAX_LIST) return null;
    const ids: string[] = [];
    for (const item of list) {
      const s = id(item);
      if (s === null) return null;
      ids.push(s);
    }
    out.push(ids);
  }
  return out;
}

function options(value: unknown): Partial<Options> | null {
  if (!isRecord(value)) return null;
  const out: Partial<Options> = {};
  if (value.casual !== undefined) {
    if (typeof value.casual !== 'boolean') return null;
    out.casual = value.casual;
  }
  if (value.h2hScoring !== undefined) {
    if (value.h2hScoring !== 'together' && value.h2hScoring !== 'versus') return null;
    out.h2hScoring = value.h2hScoring;
  }
  return out;
}

/**
 * One reader per command. Each returns a clean copy holding only the fields the command has,
 * or null when a field is missing or the wrong kind. The mapped type makes the compiler insist
 * on a reader for every command in the contract.
 */
const COMMAND_READERS: { [T in ActCommand['type']]: (raw: Raw) => Extract<ActCommand, { type: T }> | null } = {
  rename: (raw) => {
    const name = text(raw.name);
    return name === null ? null : { type: 'rename', name };
  },
  leave: () => ({ type: 'leave' }),
  kick: (raw) => {
    const playerId = id(raw.playerId);
    return playerId === null ? null : { type: 'kick', playerId };
  },
  setOptions: (raw) => {
    const opts = options(raw.options);
    return opts === null ? null : { type: 'setOptions', options: opts };
  },
  setFirstJudge: (raw) => {
    const playerId = id(raw.playerId);
    return playerId === null ? null : { type: 'setFirstJudge', playerId };
  },
  setTeams: (raw) => {
    const teams = idLists(raw.teams);
    return teams === null ? null : { type: 'setTeams', teams };
  },
  shuffleTeams: () => ({ type: 'shuffleTeams' }),
  start: () => ({ type: 'start' }),
  flip: () => ({ type: 'flip' }),
  chooseLens: (raw) => {
    const lens = index(raw.lens);
    return lens === null ? null : { type: 'chooseLens', lens };
  },
  mulligan: () => ({ type: 'mulligan' }),
  pick: (raw) => {
    const cards = indexList(raw.cards);
    return cards === null ? null : { type: 'pick', cards };
  },
  lock: (raw) => {
    const order = indexList(raw.order);
    return order === null ? null : { type: 'lock', order };
  },
  doubleDown: () => ({ type: 'doubleDown' }),
  setGuess: (raw) => {
    const order = indexList(raw.order);
    if (order === null) return null;
    // Which card this device moved: a hint, kept only when it is a card index. A device that
    // sends anything else there still has its order read.
    const moved = index(raw.moved);
    return moved === null ? { type: 'setGuess', order } : { type: 'setGuess', order, moved };
  },
  submitGuess: () => ({ type: 'submitGuess' }),
  timeUp: () => ({ type: 'timeUp' }),
  reveal: (raw) => (typeof raw.all === 'boolean' ? { type: 'reveal', all: raw.all } : null),
  nextRound: () => ({ type: 'nextRound' }),
  playAgain: () => ({ type: 'playAgain' }),
  setRules: (raw) => {
    // The engine's own reader: only the numbers a host may change, each of them a number.
    const rules = readRulesPatch(raw.rules);
    return rules === null ? null : { type: 'setRules', rules };
  },
  resetRules: () => ({ type: 'resetRules' }),
  addBot: () => ({ type: 'addBot' }),
};

function readCommand(value: unknown): ActCommand | null {
  if (!isRecord(value) || typeof value.type !== 'string') return null;
  if (!Object.hasOwn(COMMAND_READERS, value.type)) return null;
  return COMMAND_READERS[value.type as ActCommand['type']](value);
}

/** Parses one frame from a device into a checked `ClientMessage` with its code normalized. */
export function parseClientMessage(raw: string): ParsedMessage {
  let data: unknown;
  try {
    data = JSON.parse(raw);
  } catch {
    return { ok: false, error: BAD_MESSAGE };
  }
  if (!isRecord(data) || typeof data.action !== 'string') return { ok: false, error: BAD_MESSAGE };

  if (data.action === 'ping') return { ok: true, message: { action: 'ping' } };

  if (
    data.action !== 'hello' &&
    data.action !== 'join' &&
    data.action !== 'claim' &&
    data.action !== 'act' &&
    data.action !== 'addHeld' &&
    data.action !== 'report'
  ) {
    return { ok: false, error: BAD_MESSAGE };
  }

  const code = normalizeCode(data.code);
  if (code === null) return { ok: false, error: BAD_CODE };

  switch (data.action) {
    case 'hello': {
      // A device with nothing stored may send null or leave the field out. Both mean "nobody yet".
      const playerId = id(data.playerId);
      const hello: Extract<ClientMessage, { action: 'hello' }> =
        playerId === null ? { action: 'hello', code } : { action: 'hello', code, playerId };
      // Which protocol the page speaks, and whether it is asking for a new game. A page from
      // before these existed sends neither, and anything that isn't a version or `true` is dropped.
      const v = index(data.v);
      if (v !== null) hello.v = v;
      if (data.create === true) hello.create = true;
      // A phone that seats more than one player lists everyone it holds.
      const held = heldList(data.held);
      if (held !== null) hello.held = held;
      return { ok: true, message: hello };
    }
    case 'join': {
      const name = text(data.name);
      if (name === null) return { ok: false, error: BAD_MESSAGE };
      return { ok: true, message: { action: 'join', code, name } };
    }
    case 'claim': {
      const playerId = id(data.playerId);
      if (playerId === null) return { ok: false, error: BAD_MESSAGE };
      return { ok: true, message: { action: 'claim', code, playerId } };
    }
    case 'act': {
      const command = readCommand(data.command);
      if (command === null) return { ok: false, error: BAD_COMMAND };
      return { ok: true, message: { action: 'act', code, command } };
    }
    case 'addHeld': {
      const name = text(data.name);
      if (name === null) return { ok: false, error: BAD_MESSAGE };
      return { ok: true, message: { action: 'addHeld', code, name } };
    }
    case 'report': {
      // Only that it is text of a sane size. What a good note is, is the handler's call.
      if (typeof data.note !== 'string' || data.note.length > MAX_NOTE_TEXT) return { ok: false, error: BAD_MESSAGE };
      return { ok: true, message: { action: 'report', code, note: data.note } };
    }
  }
}
