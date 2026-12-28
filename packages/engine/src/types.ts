// The contract shared by the engine, the server, and the web app.
// The server holds a full `Game`. Clients only ever receive a `GameView`, which the engine
// builds per player so secrets (hands, picks, the Judge's order) never leave the server early.
// Game behavior follows the handoff's rules.md. Don't change a rule here without asking Nick.

/** Index into the flat main deck (cards.json categories in order, cards in order): 0..299. */
export type CardId = number;
/** Index into cards.json lens.cards: 0..95. */
export type LensId = number;
/** Opaque random id the server gives a player when they join. */
export type PlayerId = string;
/** Index into PlayState.seats. A seat is one player (Standard) or one team (Team Play). */
export type SeatIndex = number;

export type Mode = 'standard' | 'team' | 'h2h';
export type Flip = 'love' | 'loathe';
export type H2HScoring = 'together' | 'versus';

// ---------------------------------------------------------------------------
// Rules: every number in the game, stored with each game so a game keeps the
// rules it started with and Nick can adjust them after play-testing.
// ---------------------------------------------------------------------------

export interface StandardCount {
  /** Cards each non-Judge plays per round. */
  cardsEach: number;
  /** Turns as Judge each player takes. */
  turnsEach: number;
}

export interface VerdictBand {
  /** Highest combined score in this band; null for the top band. */
  max: number | null;
  name: string;
}

export interface Rules {
  handSize: number;
  /** Keyed by player count, 3..7. */
  standard: Record<number, StandardCount>;
  team: { teams: number; minPlayers: number; minTeamSize: number; cardsEach: number; turnsEach: number };
  /** Points for a card the table placed exactly right. */
  tableBonus: number;
  doubleDownMultiplier: number;
  mulliganDraw: number;
  lensChoices: number;
  /**
   * How long the table has for its guess, in seconds, in Standard and Team Play. 0 is no timer.
   * Games stored before the timer have no number here: read it with `guessSecondsOf` (rules.ts),
   * never straight off a stored game.
   */
  guessSeconds: number;
  h2h: {
    rounds: number;
    cards: number;
    pointsPerRight: number;
    /** Total for all five right on the first guess (5 + the bonus point). */
    perfectFirstGuess: number;
    bands: VerdictBand[];
    /** Versus only: extra pairs of rounds while tied, then a shared win. */
    maxExtraPairs: number;
  };
}

/**
 * House rules: the numbers a host may change in the lobby, as sent with `setRules`. Only the
 * fields named here can be changed, and only the ones a patch names are. What each may be is in
 * house-rules.ts.
 */
export interface RulesPatch {
  handSize?: number;
  /** Keyed by player count, like `Rules.standard`. */
  standard?: Record<number, Partial<StandardCount>>;
  team?: { cardsEach?: number; turnsEach?: number };
  tableBonus?: number;
  doubleDownMultiplier?: number;
  mulliganDraw?: number;
  lensChoices?: number;
  guessSeconds?: number;
  h2h?: { rounds?: number };
}

/** Choices the host makes in the lobby. */
export interface Options {
  /** "Playing it casual": no Lens cards, Double Down, or Mulligan. Standard and Team Play only. */
  casual: boolean;
  h2hScoring: H2HScoring;
}

// ---------------------------------------------------------------------------
// Full server-side state
// ---------------------------------------------------------------------------

export interface Player {
  id: PlayerId;
  name: string;
  joinedAt: number;
  /** True for a bot the host added to fill a seat. Missing for a person. */
  bot?: boolean;
}

export interface Lobby {
  options: Options;
  /** Team Play only: `rules.team.teams` lists of player ids. Kept valid as players join and leave. */
  teams: PlayerId[][];
  /** Who judges first ("whoever has the next birthday"). null until the host picks. */
  firstJudge: PlayerId | null;
}

export interface Seat {
  /** The player's name, or "Team 1".."Team 4". */
  name: string;
  members: PlayerId[];
  score: number;
  hand: CardId[];
  doubleDownUsed: boolean;
  mulliganUsed: boolean;
  /** Rounds this seat has judged so far. In Team Play it also picks which teammate judges next. */
  judgeTurns: number;
}

export type StandardPhase =
  | 'flip' // waiting for the Judge to flip the heart token
  | 'lens' // waiting for the Judge to pick one of the Lens cards (skipped when casual)
  | 'pick' // non-Judges pick their cards; Mulligan window
  | 'lock' // cards are face up; the Judge is deciding their order
  | 'guess' // the table arranges its guess
  | 'reveal' // the guess is in; the Judge shows their real order (all at once or one at a time)
  | 'scored'; // points shown; waiting for "next round"

export interface SeatScore {
  seat: SeatIndex;
  cards: { card: CardId; place: number; tableRight: boolean }[];
  /** The card whose place was doubled by Double Down, if any. */
  doubledCard: CardId | null;
  points: number;
}

/** The last card someone moved in the table's shared guess, and who moved it. */
export interface GuessMove {
  by: PlayerId;
  card: CardId;
}

export interface StandardRound {
  /** 0-based. Tiebreak rounds continue the count. */
  index: number;
  tiebreak: boolean;
  judgeSeat: SeatIndex;
  /** The person judging (in Team Play, one teammate; the rest of that team sit out). */
  judgePlayer: PlayerId;
  /** Seats that play cards this round, in turn order from the Judge's left. */
  playingSeats: SeatIndex[];
  cardsEach: number;
  phase: StandardPhase;
  flip: Flip | null;
  lensOptions: LensId[];
  lens: LensId | null;
  /** seat -> cards picked. */
  picks: Record<SeatIndex, CardId[]>;
  /** Seats that used their Mulligan this round. */
  mulligans: SeatIndex[];
  /** Seats that played Double Down this round. */
  doubleDowns: SeatIndex[];
  /** The played cards, shuffled, once everyone has picked. */
  row: CardId[] | null;
  /** The Judge's locked order, lowest to highest. */
  judgeOrder: CardId[] | null;
  /** The table's shared arrangement, lowest to highest. Starts as `row`. */
  guess: CardId[] | null;
  /** Missing in games stored before this was kept: read it as null. */
  guessMove?: GuessMove | null;
  /**
   * When the table's guess closes, as the server's clock reads (ms). Set when the Judge locks
   * in and the game has a timer. null with no timer, and missing in rounds stored before the
   * timer: read both as no timer. A tiebreak round has no table's guess, so it never has one.
   */
  guessEndsAt?: number | null;
  guessLocked: boolean;
  /** How many of the Judge's cards are shown so far, from the lowest up. */
  revealed: number;
  scores: SeatScore[] | null;
}

export interface StandardPlay {
  mode: 'standard' | 'team';
  seats: Seat[];
  deck: CardId[];
  discard: CardId[];
  lensDeck: LensId[];
  lensDiscard: LensId[];
  /** Judge seat for each planned round. */
  judgeOrder: SeatIndex[];
  round: StandardRound;
  history: StandardRound[];
  /** Set when the game is over. More than one seat means a shared win. */
  winners: SeatIndex[] | null;
}

export type H2HPhase =
  | 'lens' // the Judge picks one of two Lens cards
  | 'lock' // five cards are face up; the Judge is deciding their order
  | 'guess' // the Guesser arranges the cards
  | 'second' // the count is shown; the Guesser may rearrange
  | 'reveal' // the second count is shown; waiting for the Judge to show their order
  | 'scored';

export interface H2HRound {
  index: number;
  /** True for rounds added to break a Versus tie. */
  extra: boolean;
  judge: PlayerId;
  guesser: PlayerId;
  phase: H2HPhase;
  lensOptions: LensId[];
  lens: LensId | null;
  cards: CardId[];
  judgeOrder: CardId[] | null;
  /** The Guesser's working arrangement, lowest to highest. */
  guess: CardId[];
  firstGuess: CardId[] | null;
  firstCount: number | null;
  secondCount: number | null;
  perfect: boolean;
  points: number | null;
}

export interface H2HPlay {
  mode: 'h2h';
  scoring: H2HScoring;
  /** The two players, in turn order; players[0] judges first. */
  players: [PlayerId, PlayerId];
  scores: [number, number];
  deck: CardId[];
  discard: CardId[];
  lensDeck: LensId[];
  lensDiscard: LensId[];
  round: H2HRound;
  history: H2HRound[];
  /** Set when the game is over. */
  result: H2HResult | null;
}

export type H2HResult =
  | { scoring: 'together'; total: number; verdict: string; bandIndex: number }
  | { scoring: 'versus'; winners: PlayerId[] };

export type PlayState = StandardPlay | H2HPlay;

export interface LogEntry {
  at: number;
  by: PlayerId | null;
  command: Command;
}

/**
 * The cards and Lens cards a room has been dealt in the games it has finished, so the next game
 * can deal the ones nobody has seen first. See seen.ts.
 */
export interface Seen {
  cards: CardId[];
  lens: LensId[];
}

export interface Game {
  code: string;
  /** Goes up by one with every accepted command. */
  version: number;
  createdAt: number;
  updatedAt: number;
  status: 'lobby' | 'playing' | 'finished';
  hostId: PlayerId | null;
  players: Player[];
  lobby: Lobby;
  rules: Rules;
  play: PlayState | null;
  log: LogEntry[];
  /**
   * Set by "Play again" and used up when the next game starts, so it is only here in the lobby
   * between two games. Missing in a room's first game, and in games stored before this was
   * kept: read it as nothing seen. Never part of a view.
   */
  seen?: Seen;
}

// ---------------------------------------------------------------------------
// Commands: everything a player can do
// ---------------------------------------------------------------------------

export type Command =
  // lobby
  | { type: 'join'; playerId: PlayerId; name: string }
  | { type: 'rename'; name: string }
  | { type: 'leave' } // lobby only
  | { type: 'kick'; playerId: PlayerId } // host, lobby only
  | { type: 'setOptions'; options: Partial<Options> } // host
  | { type: 'setFirstJudge'; playerId: PlayerId } // host
  | { type: 'setTeams'; teams: PlayerId[][] } // host, Team Play
  | { type: 'shuffleTeams' } // host, Team Play
  | { type: 'start' } // host
  // Standard and Team Play
  | { type: 'flip' } // Judge
  | { type: 'chooseLens'; lens: LensId } // Judge (both Standard and Head to Head)
  | { type: 'mulligan' } // a playing seat, before it picks
  | { type: 'pick'; cards: CardId[] } // a playing seat
  | { type: 'lock'; order: CardId[] } // Judge (both Standard and Head to Head)
  | { type: 'doubleDown' } // a playing seat, once the cards are face up, before the Reveal
  | { type: 'setGuess'; order: CardId[]; moved?: CardId } // `moved` is the card this device moved, so the table can see who moved what; anyone at the table but the Judge and their sitting-out teammates; the Guesser in Head to Head
  | { type: 'submitGuess' } // same people; locks the table's guess (first or second guess in Head to Head)
  | { type: 'timeUp' } // anyone in the game, sent by their device when the table's timer runs out: the guess is locked as it lies
  | { type: 'reveal'; all: boolean } // Judge: show every card, or the next one
  | { type: 'nextRound' } // Judge or host
  // after the game
  | { type: 'playAgain' } // host: back to the lobby with the same players
  // house rules
  | { type: 'setRules'; rules: RulesPatch } // host, lobby only: change some of the game's numbers
  | { type: 'resetRules' } // host, lobby only: back to the printed rules
  // bots
  | { type: 'addBot' }; // host, lobby only: seat a bot. `kick` takes one out again

export type CommandResult = { ok: true; game: Game } | { ok: false; error: string };

// ---------------------------------------------------------------------------
// Views: what one player's device is allowed to know
// ---------------------------------------------------------------------------

export interface PlayerView {
  id: PlayerId;
  name: string;
  connected: boolean;
  /** True for a bot, and left out for a person. A bot has no phone, so it is never `connected`. */
  bot?: boolean;
}

export interface LobbyView {
  options: Options;
  /** The mode the current player count gives, or null when nobody can start yet (fewer than 2). */
  mode: Mode | null;
  teams: PlayerId[][];
  firstJudge: PlayerId | null;
  /** null when the host can start; otherwise a short reason to show ("Pick who judges first"). */
  startBlockedBy: string | null;
}

export type Role =
  | 'judge'
  | 'player' // plays cards and joins the table's guess
  | 'sittingOut' // the Judge's teammates in Team Play
  | 'spectator'; // not seated (opened the link after the game started)

export interface SeatView {
  name: string;
  members: PlayerId[];
  score: number;
  doubleDownUsed: boolean;
  mulliganUsed: boolean;
}

export interface StandardRoundView {
  index: number;
  tiebreak: boolean;
  judgeSeat: SeatIndex;
  judgePlayer: PlayerId;
  playingSeats: SeatIndex[];
  cardsEach: number;
  phase: StandardPhase;
  flip: Flip | null;
  /** Only the Judge sees the options, and only during the 'lens' phase. Empty otherwise. */
  lensOptions: LensId[];
  lens: LensId | null;
  /** Seats that have picked. */
  pickedSeats: SeatIndex[];
  mulligans: SeatIndex[];
  doubleDowns: SeatIndex[];
  row: CardId[] | null;
  /** The Judge's own locked order. Only the Judge gets it before the Reveal finishes. */
  judgeOrder: CardId[] | null;
  /** The Judge's order as shown so far: `row.length` slots, lowest first, null where not shown yet. */
  revealedOrder: (CardId | null)[] | null;
  guess: CardId[] | null;
  /** The last card moved in the table's guess and who moved it. Only while the table is guessing. */
  guessMove: GuessMove | null;
  /**
   * When the table's guess closes, as the server's clock reads (ms), or null when it has no
   * timer. Only while the table is guessing. A `view` message carries the server's `now` to
   * count down against, because a phone's own clock can be wrong.
   */
  guessEndsAt: number | null;
  guessLocked: boolean;
  /** Who played each card. Everyone gets it once scored; before that, only your own seat's cards. */
  owners: Record<CardId, SeatIndex>;
  scores: SeatScore[] | null;
}

export interface StandardPlayView {
  mode: 'standard' | 'team';
  seats: SeatView[];
  /** Planned rounds, not counting a tiebreak. */
  totalRounds: number;
  round: StandardRoundView;
  /** Finished rounds, fully revealed. */
  history: StandardRoundView[];
  winners: SeatIndex[] | null;
  you: {
    role: Role;
    seat: SeatIndex | null;
    /** Your seat's hand. Empty for spectators. */
    hand: CardId[];
    /** Your seat's picks this round, if made. */
    picks: CardId[] | null;
    canMulligan: boolean;
    canDoubleDown: boolean;
  };
}

export interface H2HRoundView {
  index: number;
  extra: boolean;
  judge: PlayerId;
  guesser: PlayerId;
  phase: H2HPhase;
  /** Only the Judge sees the options, and only during the 'lens' phase. */
  lensOptions: LensId[];
  lens: LensId | null;
  cards: CardId[];
  /** The Judge's own order before the Reveal; everyone once scored. */
  judgeOrder: CardId[] | null;
  guess: CardId[];
  firstGuess: CardId[] | null;
  firstCount: number | null;
  secondCount: number | null;
  perfect: boolean;
  points: number | null;
}

export interface H2HPlayView {
  mode: 'h2h';
  scoring: H2HScoring;
  players: [PlayerId, PlayerId];
  scores: [number, number];
  totalRounds: number;
  round: H2HRoundView;
  history: H2HRoundView[];
  result: H2HResult | null;
  you: { role: 'judge' | 'guesser' | 'spectator' };
}

export type PlayView = StandardPlayView | H2HPlayView;

export interface GameView {
  code: string;
  version: number;
  status: Game['status'];
  hostId: PlayerId | null;
  players: PlayerView[];
  /** The viewer, or null if this device hasn't joined or claimed a player. */
  you: { id: PlayerId; isHost: boolean } | null;
  lobby: LobbyView;
  rules: Rules;
  play: PlayView | null;
}
