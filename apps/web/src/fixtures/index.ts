// Hand-written views for the dev gallery (/dev/gallery): every screen, phase, and role, with
// no server. Each one is typed against GameView, so a change to the contract that a screen
// depends on shows up here as a type error.
//
// One story runs through the Standard fixtures: a 4-player game, round 3 of 8, Ana judging.
// Ben, Cleo, and Dev each play 2 cards. Ben plays his Double Down. The numbers at the end
// (Ben +15, Cleo +9, Dev +5) follow the rules' own scoring.
//
// The fixtures keep to what the engine sends: `history` holds only the rounds before the
// current one (so its length is the round's index), a finished game keeps its last round in
// `round`, the table's guess starts as a copy of the row, a tiebreak has no guess, and
// `lobby.teams` is empty under 8 players. A table's guess has a time it closes at, unless the
// game's timer is off.

import { DEFAULT_RULES } from '@dykm/engine';
import type {
  CardId,
  GameView,
  H2HPlayView,
  H2HRoundView,
  LensId,
  LobbyView,
  Mode,
  PlayerId,
  PlayerView,
  Role,
  Rules,
  SeatScore,
  SeatView,
  StandardPlayView,
  StandardRoundView,
} from '@dykm/engine';
import type { ConnState } from '../net/useGameSocket';

export interface Fixture {
  key: string;
  group: string;
  name: string;
  view: GameView;
  conn?: ConnState;
  /** A refused move to show as a notice. */
  notice?: string;
  scoresOpen?: boolean;
}

const RULES: Rules = structuredClone(DEFAULT_RULES);

/**
 * The time on the gallery's clock, which stands still. Every screen there is drawn as if the
 * server's clock read this, so a countdown shows the same thing on every visit and never runs
 * out by itself.
 */
export const GALLERY_NOW = Date.UTC(2026, 11, 28, 20, 0, 0);

/** The gallery's clock, to hand to a screen. */
export const galleryNow = (): number => GALLERY_NOW;

/** When a table's guess closes, for one with this many seconds left on the gallery's clock. */
const endsIn = (seconds: number): number => GALLERY_NOW + seconds * 1000;

// ---------------------------------------------------------------------------
// Cards used below, by their place in the deck
// ---------------------------------------------------------------------------

const CAMPING = 5; // Real camping, tent and all
const STEAK = 71; // A steak wrapped in gold leaf
const DATING = 106; // Reality dating shows
const GOAT_YOGA = 153; // Goat yoga
const MURDER_MYSTERY = 190; // A murder mystery dinner party
const MAGIC_8_BALL = 256; // A Magic 8 Ball making your decisions for a day
const COSTCO = 210; // A Costco run
const MULLETS = 277; // Mullets
const HORSE_COSTUME = 208; // the longest phrase in the deck
const WINDOW_SEAT = 0; // The window seat
const TIPPING = 274; // Tipping screens
const VACUUM = 211; // A new vacuum
const DND = 261; // A Dungeons & Dragons campaign that lasts three years

const LENS_BIRTHDAY: LensId = 0; // …on your birthday
const LENS_OCTOPUS: LensId = 46; // …with your pet octopus on your shoulder
const LENS_ONCE_MORE: LensId = 21; // the longest Lens
const LENS_GOOSE: LensId = 49; // …while being chased by a goose

const ROW: CardId[] = [CAMPING, STEAK, DATING, GOAT_YOGA, MURDER_MYSTERY, MAGIC_8_BALL];
const JUDGE_ORDER: CardId[] = [GOAT_YOGA, CAMPING, MAGIC_8_BALL, DATING, STEAK, MURDER_MYSTERY];
const TABLE_GUESS: CardId[] = [CAMPING, GOAT_YOGA, MAGIC_8_BALL, STEAK, DATING, MURDER_MYSTERY];
const BEN_HAND: CardId[] = [CAMPING, MURDER_MYSTERY, HORSE_COSTUME, TIPPING, VACUUM, WINDOW_SEAT];

// ---------------------------------------------------------------------------
// People
// ---------------------------------------------------------------------------

const ANA = 'p-ana';
const BEN = 'p-ben';
const CLEO = 'p-cleo';
const DEV = 'p-dev';

function people(names: [PlayerId, string][], away: PlayerId[] = []): PlayerView[] {
  return names.map(([id, name]) => ({ id, name, connected: !away.includes(id) }));
}

const FOUR = people(
  [
    [ANA, 'Ana'],
    [BEN, 'Ben'],
    [CLEO, 'Cleo'],
    [DEV, 'Dev'],
  ],
  [DEV],
);

const EIGHT_IDS: [PlayerId, string][] = [
  [ANA, 'Ana'],
  [BEN, 'Ben'],
  [CLEO, 'Cleo'],
  [DEV, 'Dev'],
  ['p-eli', 'Eli'],
  ['p-fay', 'Fay'],
  ['p-gus', 'Gus'],
  ['p-hana', 'Hana'],
];
const EIGHT = people(EIGHT_IDS);
const TEAMS: PlayerId[][] = [
  [ANA, 'p-eli'],
  [BEN, 'p-fay'],
  [CLEO, 'p-gus'],
  [DEV, 'p-hana'],
];

const TWO = people([
  [ANA, 'Ana'],
  [BEN, 'Ben'],
]);

// ---------------------------------------------------------------------------
// Builders
// ---------------------------------------------------------------------------

function lobbyState(mode: Mode | null, patch: Partial<LobbyView> = {}): LobbyView {
  return {
    options: { casual: false, h2hScoring: 'together' },
    mode,
    teams: [],
    firstJudge: null,
    startBlockedBy: null,
    ...patch,
  };
}

interface ViewOptions {
  me: PlayerId | null;
  players: PlayerView[];
  status: GameView['status'];
  lobby: LobbyView;
  play?: GameView['play'];
  hostId?: PlayerId | null;
  rules?: Rules;
}

function gameView({ me, players, status, lobby, play = null, hostId = ANA, rules = RULES }: ViewOptions): GameView {
  return {
    code: 'WXYZ',
    version: 12,
    status,
    hostId,
    players,
    you: me ? { id: me, isHost: me === hostId } : null,
    lobby,
    rules,
    play,
  };
}

function seat(name: string, members: PlayerId[], score: number, used: { dd?: boolean; mul?: boolean } = {}): SeatView {
  return { name, members, score, doubleDownUsed: used.dd ?? false, mulliganUsed: used.mul ?? false };
}

const SEATS_BEFORE: SeatView[] = [
  seat('Ana', [ANA], 14),
  seat('Ben', [BEN], 12, { mul: true }),
  seat('Cleo', [CLEO], 10, { dd: true }),
  seat('Dev', [DEV], 16),
];

function round(patch: Partial<StandardRoundView>): StandardRoundView {
  return {
    index: 2,
    tiebreak: false,
    judgeSeat: 0,
    judgePlayer: ANA,
    playingSeats: [1, 2, 3],
    cardsEach: 2,
    phase: 'flip',
    flip: null,
    lensOptions: [],
    lens: null,
    pickedSeats: [],
    mulligans: [],
    doubleDowns: [],
    row: null,
    judgeOrder: null,
    revealedOrder: null,
    guess: null,
    guessMove: null,
    guessLocked: false,
    guessEndsAt: null,
    owners: {},
    scores: null,
    ...patch,
  };
}

/**
 * How the table's guess sat against the Judge's order in each finished round: the Judge's
 * place (from 0) of the card the table put in each spot. Round 4 has the first and last cards
 * swapped, the kind of miss the results screen calls the biggest surprise.
 */
const PAST_GUESSES: number[][] = [
  [0, 1, 2, 3, 5, 4], // 4 right
  [1, 0, 2, 3, 5, 4], // 2 right
  [0, 2, 1, 3, 4, 5], // 4 right
  [5, 1, 2, 3, 4, 0], // 4 right
  [1, 2, 0, 4, 5, 3], // none right
  [0, 1, 2, 3, 4, 5], // all 6 right
  [2, 1, 0, 3, 5, 4], // 2 right
  [0, 1, 2, 4, 3, 5], // 4 right
];

/**
 * Finished rounds before the current one, each with six real cards, a table guess, and the
 * points the rules give for them. The Judge moves one seat each round and lands on
 * `judgeNow` for the current round. The seats' running totals are set by each fixture and
 * are not the sum of these rounds.
 */
function pastRounds(count: number, seatCount: number, judgeNow = 0): StandardRoundView[] {
  return Array.from({ length: count }, (_, index) => {
    const judgeSeat = (((index - count + judgeNow) % seatCount) + seatCount) % seatCount;
    const playing = Array.from({ length: seatCount }, (_, s) => s).filter((s) => s !== judgeSeat);
    // Six cards from across the deck, in the Judge's order, lowest first.
    const order: CardId[] = Array.from({ length: 6 }, (_, k) => (index * 37 + k * 41 + 9) % 300);
    const guess = (PAST_GUESSES[index % PAST_GUESSES.length] ?? []).map((at) => order[at] ?? 0);
    const owners: Record<CardId, number> = {};
    order.forEach((card, place) => {
      owners[card] = playing[(place + index) % playing.length] ?? 0;
    });
    // One seat plays its Double Down in rounds 2 and 5.
    const doubleDowns = index === 1 || index === 4 ? [playing[index % playing.length] ?? 0] : [];
    const scores: SeatScore[] = playing.map((s) => {
      const cards = order
        .map((card, at) => ({ card, place: at + 1, tableRight: guess[at] === card }))
        .filter((c) => owners[c.card] === s);
      const top = cards.reduce((best, c) => (c.place > best.place ? c : best), cards[0] ?? { card: 0, place: 0, tableRight: false });
      const doubled = doubleDowns.includes(s);
      const points =
        cards.reduce((sum, c) => sum + c.place + (c.tableRight ? RULES.tableBonus : 0), 0) +
        (doubled ? (RULES.doubleDownMultiplier - 1) * top.place : 0);
      return { seat: s, cards, doubledCard: doubled ? top.card : null, points };
    });
    return round({
      index,
      judgeSeat,
      judgePlayer: FOUR[judgeSeat % FOUR.length]?.id ?? ANA,
      playingSeats: playing,
      phase: 'scored',
      flip: index % 2 === 0 ? 'love' : 'loathe',
      lens: [LENS_BIRTHDAY, LENS_OCTOPUS, LENS_GOOSE][index % 3] ?? LENS_BIRTHDAY,
      pickedSeats: playing,
      doubleDowns,
      row: [...order].reverse(),
      judgeOrder: order,
      revealedOrder: order,
      guess,
      guessLocked: true,
      owners,
      scores,
    });
  });
}

/** Which seat each of the four sits in, and their role when Ana judges. */
const SEAT_OF: Record<PlayerId, number> = { [ANA]: 0, [BEN]: 1, [CLEO]: 2, [DEV]: 3 };

interface StandardOptions {
  me: PlayerId | null;
  round: Partial<StandardRoundView>;
  you?: Partial<StandardPlayView['you']>;
  seats?: SeatView[];
  casual?: boolean;
  status?: GameView['status'];
  winners?: number[] | null;
  /** For a game with house rules. */
  rules?: Rules;
}

function standard({ me, round: roundPatch, you = {}, seats = SEATS_BEFORE, casual = false, status = 'playing', winners = null, rules }: StandardOptions): GameView {
  const r = round(roundPatch);
  const seatIndex = me === null ? null : (SEAT_OF[me] ?? null);
  const role: Role = me === null ? 'spectator' : me === r.judgePlayer ? 'judge' : r.playingSeats.includes(seatIndex ?? -1) ? 'player' : 'sittingOut';
  const play: StandardPlayView = {
    mode: 'standard',
    seats,
    totalRounds: 8,
    round: r,
    history: pastRounds(r.index, seats.length, r.judgeSeat),
    winners,
    you: { role, seat: seatIndex, hand: [], picks: null, canMulligan: false, canDoubleDown: false, ...you },
  };
  return gameView({
    me,
    players: FOUR,
    status,
    lobby: lobbyState('standard', { options: { casual, h2hScoring: 'together' }, firstJudge: ANA }),
    play,
    rules,
  });
}

const BEN_OWNS: Record<CardId, number> = { [CAMPING]: 1, [MURDER_MYSTERY]: 1 };
const ALL_OWNERS: Record<CardId, number> = {
  [CAMPING]: 1,
  [MURDER_MYSTERY]: 1,
  [STEAK]: 2,
  [MAGIC_8_BALL]: 2,
  [DATING]: 3,
  [GOAT_YOGA]: 3,
};

const ROUND_SCORES: SeatScore[] = [
  {
    seat: 1,
    cards: [
      { card: CAMPING, place: 2, tableRight: false },
      { card: MURDER_MYSTERY, place: 6, tableRight: true },
    ],
    doubledCard: MURDER_MYSTERY,
    points: 15,
  },
  {
    seat: 2,
    cards: [
      { card: STEAK, place: 5, tableRight: false },
      { card: MAGIC_8_BALL, place: 3, tableRight: true },
    ],
    doubledCard: null,
    points: 9,
  },
  {
    seat: 3,
    cards: [
      { card: DATING, place: 4, tableRight: false },
      { card: GOAT_YOGA, place: 1, tableRight: false },
    ],
    doubledCard: null,
    points: 5,
  },
];

const SEATS_AFTER: SeatView[] = [
  seat('Ana', [ANA], 14),
  seat('Ben', [BEN], 27, { mul: true, dd: true }),
  seat('Cleo', [CLEO], 19, { dd: true }),
  seat('Dev', [DEV], 21),
];

const FACE_UP: Partial<StandardRoundView> = {
  flip: 'love',
  lens: LENS_BIRTHDAY,
  pickedSeats: [1, 2, 3],
  row: ROW,
  guess: ROW,
};

/** The story's round, scored. Also the last round of the finished games. */
const SCORED: Partial<StandardRoundView> = {
  flip: 'love',
  lens: LENS_BIRTHDAY,
  pickedSeats: [1, 2, 3],
  row: ROW,
  phase: 'scored',
  guess: TABLE_GUESS,
  guessLocked: true,
  judgeOrder: JUDGE_ORDER,
  revealedOrder: JUDGE_ORDER,
  owners: ALL_OWNERS,
  doubleDowns: [1],
  scores: ROUND_SCORES,
};

/** The table's guess under way, with 42 seconds of the printed minute left. */
const GUESSING: Partial<StandardRoundView> = { ...FACE_UP, phase: 'guess', guess: TABLE_GUESS, guessEndsAt: endsIn(42) };

function revealed(count: number): (CardId | null)[] {
  return JUDGE_ORDER.map((card, index) => (index < count ? card : null));
}

// ---------------------------------------------------------------------------
// Lobby and joining
// ---------------------------------------------------------------------------

const lobbyFixtures: Fixture[] = [
  {
    key: 'join-empty',
    group: 'Joining',
    name: 'Join: nobody here yet',
    view: gameView({ me: null, players: [], status: 'lobby', lobby: lobbyState(null, { startBlockedBy: 'You need at least 2 players to start.' }), hostId: null }),
  },
  {
    key: 'join-some',
    group: 'Joining',
    name: 'Join: three already in',
    view: gameView({ me: null, players: FOUR.slice(0, 3), status: 'lobby', lobby: lobbyState('standard', { startBlockedBy: 'Pick who judges first.' }) }),
  },
  {
    key: 'claim',
    group: 'Joining',
    name: 'Game running, not joined: "That’s me"',
    view: standard({ me: null, round: { ...GUESSING, doubleDowns: [1] } }),
  },
  {
    key: 'lobby-one',
    group: 'Lobby',
    name: 'Host, alone so far',
    view: gameView({
      me: ANA,
      players: FOUR.slice(0, 1),
      status: 'lobby',
      lobby: lobbyState(null, { startBlockedBy: 'You need at least 2 players to start.' }),
    }),
  },
  {
    key: 'lobby-host-blocked',
    group: 'Lobby',
    name: 'Host, Standard, no first Judge yet',
    view: gameView({ me: ANA, players: FOUR, status: 'lobby', lobby: lobbyState('standard', { startBlockedBy: 'Pick who judges first.' }) }),
  },
  {
    key: 'lobby-host-ready',
    group: 'Lobby',
    name: 'Host, Standard, ready to start (casual on)',
    view: gameView({
      me: ANA,
      players: FOUR,
      status: 'lobby',
      lobby: lobbyState('standard', { firstJudge: CLEO, options: { casual: true, h2hScoring: 'together' } }),
    }),
  },
  {
    key: 'lobby-guest',
    group: 'Lobby',
    name: 'Not the host, Standard',
    view: gameView({ me: BEN, players: FOUR, status: 'lobby', lobby: lobbyState('standard', { firstJudge: CLEO }) }),
  },
  {
    key: 'lobby-h2h-host',
    group: 'Lobby',
    name: 'Host, Head to Head',
    view: gameView({
      me: ANA,
      players: TWO,
      status: 'lobby',
      lobby: lobbyState('h2h', { firstJudge: ANA, options: { casual: false, h2hScoring: 'versus' } }),
    }),
  },
  {
    key: 'lobby-team-host',
    group: 'Lobby',
    name: 'Host, Team Play, team editor',
    view: gameView({
      me: ANA,
      players: EIGHT,
      status: 'lobby',
      lobby: lobbyState('team', {
        teams: [[ANA, 'p-eli', CLEO], [BEN, 'p-fay'], ['p-gus'], [DEV, 'p-hana']],
        firstJudge: BEN,
        startBlockedBy: 'Each team needs 2 or more players.',
      }),
    }),
  },
  {
    key: 'lobby-team-guest',
    group: 'Lobby',
    name: 'Not the host, Team Play',
    view: gameView({ me: 'p-fay', players: EIGHT, status: 'lobby', lobby: lobbyState('team', { teams: TEAMS, firstJudge: BEN }) }),
  },
];

// ---------------------------------------------------------------------------
// Standard
// ---------------------------------------------------------------------------

const standardFixtures: Fixture[] = [
  { key: 'std-flip-judge', group: 'Standard', name: 'Flip: the Judge', view: standard({ me: ANA, round: { phase: 'flip' } }) },
  { key: 'std-flip-player', group: 'Standard', name: 'Flip: a player', view: standard({ me: BEN, round: { phase: 'flip' } }) },
  {
    key: 'std-lens-judge',
    group: 'Standard',
    name: 'Lens: the Judge chooses',
    view: standard({ me: ANA, round: { phase: 'lens', flip: 'love', lensOptions: [LENS_OCTOPUS, LENS_ONCE_MORE] } }),
  },
  {
    key: 'std-lens-player',
    group: 'Standard',
    name: 'Lens: a player waits (Loathe It)',
    view: standard({ me: BEN, round: { phase: 'lens', flip: 'loathe' } }),
  },
  {
    key: 'std-pick-player',
    group: 'Standard',
    name: 'Pick: a player, Mulligan available',
    view: standard({
      me: CLEO,
      round: { phase: 'pick', flip: 'love', lens: LENS_BIRTHDAY, pickedSeats: [3], mulligans: [1] },
      you: { hand: [STEAK, MAGIC_8_BALL, HORSE_COSTUME, TIPPING, DND, WINDOW_SEAT], canMulligan: true },
      seats: [seat('Ana', [ANA], 14), seat('Ben', [BEN], 12, { mul: true }), seat('Cleo', [CLEO], 10, { dd: true }), seat('Dev', [DEV], 16)],
    }),
  },
  {
    key: 'std-pick-player-scores',
    group: 'Standard',
    name: 'Pick: a player, scoreboard open',
    scoresOpen: true,
    view: standard({
      me: BEN,
      round: { phase: 'pick', flip: 'love', lens: LENS_ONCE_MORE, pickedSeats: [3] },
      you: { hand: BEN_HAND },
    }),
  },
  {
    key: 'std-pick-done',
    group: 'Standard',
    name: 'Pick: a player whose cards are in',
    view: standard({
      me: BEN,
      round: { phase: 'pick', flip: 'love', lens: LENS_BIRTHDAY, pickedSeats: [1, 3], mulligans: [1], owners: BEN_OWNS },
      you: { hand: [HORSE_COSTUME, TIPPING, VACUUM, WINDOW_SEAT], picks: [CAMPING, MURDER_MYSTERY] },
    }),
  },
  {
    key: 'std-pick-judge',
    group: 'Standard',
    name: 'Pick: the Judge waits',
    view: standard({ me: ANA, round: { phase: 'pick', flip: 'love', lens: LENS_OCTOPUS, pickedSeats: [1] } }),
  },
  {
    key: 'std-lock-judge',
    group: 'Standard',
    name: 'Lock in: the Judge orders the row',
    view: standard({ me: ANA, round: { ...FACE_UP, phase: 'lock' } }),
  },
  {
    key: 'std-lock-judge-loathe',
    group: 'Standard',
    name: 'Lock in: the Judge, a Loathe It round',
    view: standard({ me: ANA, round: { ...FACE_UP, flip: 'loathe', lens: LENS_GOOSE, phase: 'lock', doubleDowns: [1] } }),
  },
  {
    key: 'std-lock-player',
    group: 'Standard',
    name: 'Lock in: a player, Double Down available',
    view: standard({
      me: BEN,
      round: { ...FACE_UP, phase: 'lock', owners: BEN_OWNS },
      you: { hand: [HORSE_COSTUME, TIPPING, VACUUM, WINDOW_SEAT], picks: [CAMPING, MURDER_MYSTERY], canDoubleDown: true },
    }),
  },
  {
    key: 'std-guess-player',
    group: 'Standard',
    name: 'The table’s guess: a player, the timer running',
    view: standard({
      me: BEN,
      round: { ...GUESSING, owners: BEN_OWNS, doubleDowns: [3] },
      you: { picks: [CAMPING, MURDER_MYSTERY], canDoubleDown: true },
    }),
  },
  {
    key: 'std-guess-last',
    group: 'Standard',
    name: 'The table’s guess: a player, the last 10 seconds',
    view: standard({
      me: CLEO,
      round: { ...GUESSING, guessEndsAt: endsIn(8), owners: { [STEAK]: 2, [MAGIC_8_BALL]: 2 }, guessMove: { by: BEN, card: GOAT_YOGA } },
      you: { picks: [STEAK, MAGIC_8_BALL] },
    }),
  },
  {
    key: 'std-guess-times-up',
    group: 'Standard',
    name: 'The table’s guess: a player, time’s up and the row is locked',
    view: standard({
      me: CLEO,
      round: { ...GUESSING, guessEndsAt: endsIn(0), owners: { [STEAK]: 2, [MAGIC_8_BALL]: 2 }, guessMove: { by: BEN, card: GOAT_YOGA } },
      you: { picks: [STEAK, MAGIC_8_BALL] },
    }),
  },
  {
    key: 'std-guess-judge',
    group: 'Standard',
    name: 'The table’s guess: the Judge watches, the timer running',
    view: standard({ me: ANA, round: { ...GUESSING, judgeOrder: JUDGE_ORDER, doubleDowns: [1] } }),
  },
  {
    key: 'std-guess-judge-times-up',
    group: 'Standard',
    name: 'The table’s guess: the Judge watches, time’s up',
    view: standard({ me: ANA, round: { ...GUESSING, guessEndsAt: endsIn(0), judgeOrder: JUDGE_ORDER } }),
  },
  {
    key: 'std-guess-no-timer',
    group: 'Standard',
    name: 'The table’s guess: a game with the timer off (a house rule)',
    scoresOpen: true,
    view: standard({
      me: BEN,
      round: { ...GUESSING, guessEndsAt: null, owners: BEN_OWNS },
      you: { picks: [CAMPING, MURDER_MYSTERY] },
      rules: { ...RULES, guessSeconds: 0 },
    }),
  },
  {
    key: 'std-reveal-judge',
    group: 'Standard',
    name: 'Reveal: the Judge, nothing shown yet',
    view: standard({
      me: ANA,
      round: { ...FACE_UP, phase: 'reveal', guess: TABLE_GUESS, guessLocked: true, judgeOrder: JUDGE_ORDER, revealedOrder: revealed(0), doubleDowns: [1] },
    }),
  },
  {
    key: 'std-reveal-player',
    group: 'Standard',
    name: 'Reveal: a player, three cards shown',
    view: standard({
      me: BEN,
      round: { ...FACE_UP, phase: 'reveal', guess: TABLE_GUESS, guessLocked: true, revealedOrder: revealed(3), owners: BEN_OWNS, doubleDowns: [1] },
      you: { picks: [CAMPING, MURDER_MYSTERY] },
      seats: [seat('Ana', [ANA], 14), seat('Ben', [BEN], 12, { mul: true, dd: true }), seat('Cleo', [CLEO], 10, { dd: true }), seat('Dev', [DEV], 16)],
    }),
  },
  {
    key: 'std-reveal-last-chance',
    group: 'Standard',
    name: 'Reveal: a player, last chance to Double Down',
    view: standard({
      me: DEV,
      round: { ...FACE_UP, phase: 'reveal', guess: TABLE_GUESS, guessLocked: true, revealedOrder: revealed(0), owners: { [DATING]: 3, [GOAT_YOGA]: 3 } },
      you: { picks: [DATING, GOAT_YOGA], canDoubleDown: true },
    }),
  },
  {
    key: 'std-scored-player',
    group: 'Standard',
    name: 'Scored: a player',
    view: standard({
      me: BEN,
      round: {
        ...FACE_UP,
        phase: 'scored',
        guess: TABLE_GUESS,
        guessLocked: true,
        judgeOrder: JUDGE_ORDER,
        revealedOrder: JUDGE_ORDER,
        owners: ALL_OWNERS,
        doubleDowns: [1],
        scores: ROUND_SCORES,
      },
      you: { picks: [CAMPING, MURDER_MYSTERY] },
      seats: SEATS_AFTER,
    }),
  },
  {
    key: 'std-scored-judge',
    group: 'Standard',
    name: 'Scored: the Judge (also the host)',
    view: standard({
      me: ANA,
      round: {
        ...FACE_UP,
        phase: 'scored',
        guess: TABLE_GUESS,
        guessLocked: true,
        judgeOrder: JUDGE_ORDER,
        revealedOrder: JUDGE_ORDER,
        owners: ALL_OWNERS,
        doubleDowns: [1],
        scores: ROUND_SCORES,
      },
      seats: SEATS_AFTER,
    }),
  },
  {
    key: 'std-casual-pick',
    group: 'Standard',
    name: 'Playing it casual: pick (no Lens, no tokens)',
    scoresOpen: true,
    view: standard({
      me: BEN,
      casual: true,
      round: { phase: 'pick', flip: 'loathe', pickedSeats: [] },
      you: { hand: BEN_HAND },
      seats: [seat('Ana', [ANA], 14), seat('Ben', [BEN], 12), seat('Cleo', [CLEO], 10), seat('Dev', [DEV], 16)],
    }),
  },
  {
    key: 'std-notice',
    group: 'Standard',
    name: 'Reconnecting, with a refused move',
    conn: 'reconnecting',
    notice: 'Only the Judge can flip the heart token.',
    view: standard({ me: BEN, round: { phase: 'flip' } }),
  },
];

// A tie at the top between Ben and Dev after round 8. Ana is the next seat that isn't tied.
const TIED_SEATS: SeatView[] = [
  seat('Ana', [ANA], 41, { dd: true, mul: true }),
  seat('Ben', [BEN], 52, { dd: true, mul: true }),
  seat('Cleo', [CLEO], 47, { dd: true }),
  seat('Dev', [DEV], 52, { mul: true }),
];
const TIEBREAK: Partial<StandardRoundView> = { index: 8, tiebreak: true, playingSeats: [1, 3], cardsEach: 1 };

const TIEBREAK_SCORED: Partial<StandardRoundView> = {
  ...TIEBREAK,
  phase: 'scored',
  flip: 'love',
  lens: LENS_GOOSE,
  pickedSeats: [1, 3],
  row: [MULLETS, COSTCO],
  judgeOrder: [COSTCO, MULLETS],
  revealedOrder: [COSTCO, MULLETS],
  owners: { [MULLETS]: 1, [COSTCO]: 3 },
  // Tiebreak scores carry places but no points: the highest card's seat wins.
  scores: [
    { seat: 1, cards: [{ card: MULLETS, place: 2, tableRight: false }], doubledCard: null, points: 0 },
    { seat: 3, cards: [{ card: COSTCO, place: 1, tableRight: false }], doubledCard: null, points: 0 },
  ],
};

const endFixtures: Fixture[] = [
  {
    key: 'tie-flip-judge',
    group: 'Tiebreak and results',
    name: 'Tiebreak: the Judge flips',
    view: standard({ me: ANA, seats: TIED_SEATS, round: { ...TIEBREAK, phase: 'flip' } }),
  },
  {
    key: 'tie-pick-player',
    group: 'Tiebreak and results',
    name: 'Tiebreak: a tied player picks one card',
    view: standard({
      me: BEN,
      seats: TIED_SEATS,
      round: { ...TIEBREAK, phase: 'pick', flip: 'love', lens: LENS_GOOSE },
      you: { hand: BEN_HAND },
    }),
  },
  {
    key: 'tie-pick-out',
    group: 'Tiebreak and results',
    name: 'Tiebreak: someone who isn’t tied',
    view: standard({
      me: CLEO,
      seats: TIED_SEATS,
      round: { ...TIEBREAK, phase: 'pick', flip: 'love', lens: LENS_GOOSE, pickedSeats: [3] },
    }),
  },
  {
    key: 'tie-reveal',
    group: 'Tiebreak and results',
    name: 'Tiebreak: the Reveal (no table’s guess)',
    view: standard({
      me: ANA,
      seats: TIED_SEATS,
      round: {
        ...TIEBREAK,
        phase: 'reveal',
        flip: 'love',
        lens: LENS_GOOSE,
        pickedSeats: [1, 3],
        row: [MULLETS, COSTCO],
        judgeOrder: [COSTCO, MULLETS],
        revealedOrder: [COSTCO, null],
      },
    }),
  },
  {
    key: 'tie-scored',
    group: 'Tiebreak and results',
    name: 'Tiebreak: settled',
    view: standard({ me: BEN, seats: TIED_SEATS, round: TIEBREAK_SCORED }),
  },
  {
    key: 'end-winner',
    group: 'Tiebreak and results',
    name: 'Final results: you win (host sees "Play again")',
    view: standard({
      me: ANA,
      status: 'finished',
      winners: [0],
      seats: [seat('Ana', [ANA], 58), seat('Ben', [BEN], 44), seat('Cleo', [CLEO], 51), seat('Dev', [DEV], 37)],
      round: { ...SCORED, index: 7 },
    }),
  },
  {
    key: 'end-shared',
    group: 'Tiebreak and results',
    name: 'Final results: a shared win, not the host',
    view: standard({
      me: CLEO,
      status: 'finished',
      winners: [0, 1, 2, 3],
      seats: [seat('Ana', [ANA], 40), seat('Ben', [BEN], 40), seat('Cleo', [CLEO], 40), seat('Dev', [DEV], 40)],
      round: { ...SCORED, index: 7 },
    }),
  },
  {
    key: 'end-tiebreak',
    group: 'Tiebreak and results',
    name: 'Final results: settled by the tiebreak',
    view: standard({
      me: DEV,
      status: 'finished',
      winners: [1],
      seats: TIED_SEATS,
      round: TIEBREAK_SCORED,
    }),
  },
];

// ---------------------------------------------------------------------------
// Team Play: 8 players in 4 teams. Team 1 (Ana and Eli) judges; Ana is the Judge, Eli sits out.
// ---------------------------------------------------------------------------

const TEAM_SEATS: SeatView[] = [
  seat('Team 1', TEAMS[0] ?? [], 14),
  seat('Team 2', TEAMS[1] ?? [], 27, { mul: true, dd: true }),
  seat('Team 3', TEAMS[2] ?? [], 19, { dd: true }),
  seat('Team 4', TEAMS[3] ?? [], 21),
];

function team(me: PlayerId | null, roundPatch: Partial<StandardRoundView>, you: Partial<StandardPlayView['you']> = {}, extra: { status?: GameView['status']; winners?: number[] | null } = {}): GameView {
  const r = round(roundPatch);
  const seatIndex = me === null ? null : TEAMS.findIndex((members) => members.includes(me));
  const role: Role = me === null ? 'spectator' : me === r.judgePlayer ? 'judge' : r.playingSeats.includes(seatIndex ?? -1) ? 'player' : 'sittingOut';
  const play: StandardPlayView = {
    mode: 'team',
    seats: TEAM_SEATS,
    totalRounds: 8,
    round: r,
    history: pastRounds(r.index, TEAM_SEATS.length, r.judgeSeat),
    winners: extra.winners ?? null,
    you: { role, seat: seatIndex, hand: [], picks: null, canMulligan: false, canDoubleDown: false, ...you },
  };
  return gameView({
    me,
    players: EIGHT,
    status: extra.status ?? 'playing',
    lobby: lobbyState('team', { teams: TEAMS, firstJudge: ANA }),
    play,
  });
}

const teamFixtures: Fixture[] = [
  {
    key: 'team-pick',
    group: 'Team Play',
    name: 'Pick: a teammate picks for the team',
    view: team('p-fay', { phase: 'pick', flip: 'love', lens: LENS_OCTOPUS, pickedSeats: [3] }, { hand: BEN_HAND, canMulligan: false }),
  },
  {
    key: 'team-guess-out',
    group: 'Team Play',
    name: 'The table’s guess: the Judge’s teammate sits out',
    view: team('p-eli', { ...GUESSING, doubleDowns: [1] }),
  },
  {
    key: 'team-guess-player',
    group: 'Team Play',
    name: 'The table’s guess: a team at the table',
    scoresOpen: true,
    view: team('p-gus', { ...GUESSING, owners: { [STEAK]: 2, [MAGIC_8_BALL]: 2 } }, { picks: [STEAK, MAGIC_8_BALL] }),
  },
  {
    key: 'team-scored',
    group: 'Team Play',
    name: 'Scored: a team',
    view: team(
      'p-fay',
      {
        ...FACE_UP,
        phase: 'scored',
        guess: TABLE_GUESS,
        guessLocked: true,
        judgeOrder: JUDGE_ORDER,
        revealedOrder: JUDGE_ORDER,
        owners: ALL_OWNERS,
        doubleDowns: [1],
        scores: ROUND_SCORES,
      },
      { picks: [CAMPING, MURDER_MYSTERY] },
    ),
  },
  {
    key: 'team-end',
    group: 'Team Play',
    name: 'Final results: Team Play',
    view: team('p-fay', { ...SCORED, index: 7 }, { picks: [CAMPING, MURDER_MYSTERY] }, { status: 'finished', winners: [1] }),
  },
];

// ---------------------------------------------------------------------------
// Head to Head: Ben judged first, so in round 4 of 8 Ana judges and Ben guesses.
// ---------------------------------------------------------------------------

const H2H_CARDS: CardId[] = [CAMPING, STEAK, DATING, GOAT_YOGA, MULLETS];
const H2H_ORDER: CardId[] = [MULLETS, CAMPING, DATING, GOAT_YOGA, STEAK];
const H2H_FIRST: CardId[] = [CAMPING, MULLETS, DATING, STEAK, GOAT_YOGA]; // 1 right
const H2H_SECOND: CardId[] = [MULLETS, CAMPING, DATING, STEAK, GOAT_YOGA]; // 3 right

function h2hRound(patch: Partial<H2HRoundView>): H2HRoundView {
  return {
    index: 3,
    extra: false,
    judge: ANA,
    guesser: BEN,
    phase: 'lens',
    lensOptions: [],
    lens: null,
    cards: H2H_CARDS,
    judgeOrder: null,
    guess: H2H_CARDS,
    firstGuess: null,
    firstCount: null,
    secondCount: null,
    perfect: false,
    points: null,
    ...patch,
  };
}

/** Who judges a round: they swap every round, and Ben judged the first. */
function h2hJudge(index: number): PlayerId {
  return index % 2 === 0 ? BEN : ANA;
}

/** The first rounds of a game, scored: one per number of points (a 6 is a perfect first guess). */
function h2hPast(points: number[]): H2HRoundView[] {
  return points.map((scored, index) => {
    const judge = h2hJudge(index);
    const perfect = scored === RULES.h2h.perfectFirstGuess;
    return h2hRound({
      index,
      extra: index >= RULES.h2h.rounds,
      judge,
      guesser: judge === ANA ? BEN : ANA,
      phase: 'scored',
      lens: LENS_BIRTHDAY,
      judgeOrder: H2H_ORDER,
      guess: perfect ? H2H_ORDER : H2H_SECOND,
      firstGuess: perfect ? H2H_ORDER : H2H_FIRST,
      firstCount: perfect ? RULES.h2h.cards : 1,
      secondCount: perfect ? RULES.h2h.cards : scored,
      perfect,
      points: scored,
    });
  });
}

/** Each player's total from the rounds where they guessed: [Ana, Ben]. */
function h2hScores(rounds: H2HRoundView[]): [number, number] {
  const total = (id: PlayerId) => rounds.filter((r) => r.guesser === id).reduce((sum, r) => sum + (r.points ?? 0), 0);
  return [total(ANA), total(BEN)];
}

/** A full game: 8 rounds for 23 points. Ana ends on 7, Ben on 16. */
const H2H_GAME = [3, 6, 1, 3, 2, 4, 1, 3];
/** A Versus game that is tied at 11 each after 8 rounds, so it goes to extra rounds. */
const H2H_TIED_GAME = [3, 6, 1, 3, 2, 2, 5, 0];

interface H2HOptions {
  me: PlayerId | null;
  round: Partial<H2HRoundView>;
  scoring?: 'together' | 'versus';
  /** The points of every round before this one. `history` and the scores follow from it. */
  before?: number[];
  status?: GameView['status'];
  result?: H2HPlayView['result'];
}

function h2h({ me, round: patch, scoring = 'together', before = H2H_GAME.slice(0, 3), status = 'playing', result = null }: H2HOptions): GameView {
  const history = h2hPast(before);
  const index = history.length;
  const judge = h2hJudge(index);
  const r = h2hRound({ index, extra: index >= RULES.h2h.rounds, judge, guesser: judge === ANA ? BEN : ANA, ...patch });
  const play: H2HPlayView = {
    mode: 'h2h',
    scoring,
    players: [ANA, BEN],
    // The round's points are already in the scores once it is scored.
    scores: h2hScores(r.phase === 'scored' ? [...history, r] : history),
    totalRounds: RULES.h2h.rounds,
    round: r,
    history,
    result,
    you: { role: me === r.judge ? 'judge' : me === r.guesser ? 'guesser' : 'spectator' },
  };
  return gameView({
    me,
    players: TWO,
    status,
    lobby: lobbyState('h2h', { options: { casual: false, h2hScoring: scoring }, firstJudge: BEN }),
    play,
  });
}

/** The five cards are dealt when the Lens is chosen, so the Lens phase has none yet. */
const NO_CARDS: Partial<H2HRoundView> = { cards: [], guess: [] };
const LOCKED: Partial<H2HRoundView> = { lens: LENS_OCTOPUS };
const SECOND_COUNT: Partial<H2HRoundView> = { ...LOCKED, guess: H2H_SECOND, firstGuess: H2H_FIRST, firstCount: 1, secondCount: 3 };
const H2H_SCORED: Partial<H2HRoundView> = { ...SECOND_COUNT, phase: 'scored', judgeOrder: H2H_ORDER, points: 3 };

const h2hFixtures: Fixture[] = [
  {
    key: 'h2h-lens-judge',
    group: 'Head to Head',
    name: 'Lens: the Judge chooses',
    view: h2h({ me: ANA, round: { ...NO_CARDS, phase: 'lens', lensOptions: [LENS_OCTOPUS, LENS_GOOSE] } }),
  },
  { key: 'h2h-lens-guesser', group: 'Head to Head', name: 'Lens: the Guesser waits', view: h2h({ me: BEN, round: { ...NO_CARDS, phase: 'lens' } }) },
  { key: 'h2h-lock-judge', group: 'Head to Head', name: 'Lock in: the Judge', view: h2h({ me: ANA, round: { ...LOCKED, phase: 'lock' } }) },
  { key: 'h2h-lock-guesser', group: 'Head to Head', name: 'Lock in: the Guesser waits', view: h2h({ me: BEN, round: { ...LOCKED, phase: 'lock' } }) },
  { key: 'h2h-guess-guesser', group: 'Head to Head', name: 'Guess: the Guesser', view: h2h({ me: BEN, round: { ...LOCKED, phase: 'guess', guess: H2H_FIRST } }) },
  {
    key: 'h2h-guess-judge',
    group: 'Head to Head',
    name: 'Guess: the Judge watches (Versus)',
    scoresOpen: true,
    view: h2h({ me: ANA, scoring: 'versus', round: { ...LOCKED, phase: 'guess', guess: H2H_FIRST, judgeOrder: H2H_ORDER } }),
  },
  {
    key: 'h2h-second-guesser',
    group: 'Head to Head',
    name: 'Second guess: the Guesser sees the count',
    view: h2h({ me: BEN, round: { ...LOCKED, phase: 'second', guess: H2H_FIRST, firstGuess: H2H_FIRST, firstCount: 1 } }),
  },
  {
    key: 'h2h-second-judge',
    group: 'Head to Head',
    name: 'Second guess: the Judge watches',
    view: h2h({ me: ANA, round: { ...LOCKED, phase: 'second', guess: H2H_SECOND, firstGuess: H2H_FIRST, firstCount: 1, judgeOrder: H2H_ORDER } }),
  },
  {
    key: 'h2h-reveal-judge',
    group: 'Head to Head',
    name: 'Reveal: the Judge shows the order',
    view: h2h({ me: ANA, round: { ...SECOND_COUNT, phase: 'reveal', judgeOrder: H2H_ORDER } }),
  },
  {
    key: 'h2h-reveal-perfect',
    group: 'Head to Head',
    name: 'Reveal: a perfect first guess, the Guesser',
    // A perfect first guess skips the second guess: the second count is set to 5 as well.
    view: h2h({ me: BEN, round: { ...LOCKED, phase: 'reveal', guess: H2H_ORDER, firstGuess: H2H_ORDER, firstCount: 5, secondCount: 5, perfect: true } }),
  },
  { key: 'h2h-scored-together', group: 'Head to Head', name: 'Scored: Together', scoresOpen: true, view: h2h({ me: BEN, round: H2H_SCORED }) },
  {
    key: 'h2h-scored-versus',
    group: 'Head to Head',
    name: 'Scored: Versus, the Judge (host) moves on',
    view: h2h({ me: ANA, scoring: 'versus', round: H2H_SCORED }),
  },
  {
    key: 'h2h-scored-last',
    group: 'Head to Head',
    name: 'Scored: the last round, on to the results',
    view: h2h({ me: ANA, before: H2H_GAME.slice(0, 7), round: H2H_SCORED }),
  },
  {
    key: 'h2h-extra-guess',
    group: 'Head to Head',
    name: 'Versus, tied after 8: an extra round, the Guesser',
    scoresOpen: true,
    view: h2h({ me: ANA, scoring: 'versus', before: H2H_TIED_GAME, round: { ...LOCKED, phase: 'guess', guess: H2H_FIRST } }),
  },
  {
    key: 'h2h-extra-scored',
    group: 'Head to Head',
    name: 'Versus: the second extra round, scored',
    view: h2h({ me: ANA, scoring: 'versus', before: [...H2H_TIED_GAME, 2], round: H2H_SCORED }),
  },
  {
    key: 'h2h-end-together',
    group: 'Head to Head',
    name: 'Final: Together, the verdict ladder',
    // The last round stays in `round`; it is not in `history`.
    view: h2h({
      me: ANA,
      status: 'finished',
      before: H2H_GAME.slice(0, 7),
      round: H2H_SCORED,
      result: { scoring: 'together', total: 23, verdict: 'Old Married Couple', bandIndex: 3 },
    }),
  },
  {
    key: 'h2h-end-versus',
    group: 'Head to Head',
    name: 'Final: Versus, the other player won',
    view: h2h({
      me: ANA,
      scoring: 'versus',
      status: 'finished',
      before: H2H_GAME.slice(0, 7),
      round: H2H_SCORED,
      result: { scoring: 'versus', winners: [BEN] },
    }),
  },
  {
    key: 'h2h-end-versus-extra',
    group: 'Head to Head',
    name: 'Final: Versus, won in the extra rounds',
    view: h2h({
      me: BEN,
      scoring: 'versus',
      status: 'finished',
      before: [...H2H_TIED_GAME, 2],
      round: H2H_SCORED,
      result: { scoring: 'versus', winners: [BEN] },
    }),
  },
];

export const FIXTURES: Fixture[] = [...lobbyFixtures, ...standardFixtures, ...endFixtures, ...teamFixtures, ...h2hFixtures];
