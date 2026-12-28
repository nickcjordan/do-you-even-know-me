// What one device is allowed to know. viewFor is the only way state reaches a client, so every
// hiding rule lives here: no other seat's hand, no card owners before scoring, no Judge's order
// before it is revealed (except to the Judge), no Lens options (except to the Judge while they
// choose), and never the decks or the move log.

import { startBlockedBy } from './game.js';
import { guessSecondsOf, modeForPlayerCount } from './rules.js';
import { roleOf, seatOf } from './standard.js';
import type {
  CardId,
  Game,
  GameView,
  H2HPlay,
  H2HPlayView,
  H2HRound,
  H2HRoundView,
  PlayerId,
  SeatIndex,
  StandardPlay,
  StandardPlayView,
  StandardRound,
  StandardRoundView,
} from './types.js';
import { clone } from './util.js';

function standardRoundView(round: StandardRound, viewer: PlayerId | null, viewerSeat: SeatIndex | null): StandardRoundView {
  const isJudge = viewer !== null && viewer === round.judgePlayer;
  const scored = round.phase === 'scored';

  const owners: Record<CardId, SeatIndex> = {};
  const pickedSeats: SeatIndex[] = [];
  for (const seat of round.playingSeats) {
    const cards = round.picks[seat];
    if (cards === undefined) continue;
    pickedSeats.push(seat);
    if (scored || seat === viewerSeat) for (const card of cards) owners[card] = seat;
  }

  let revealedOrder: (CardId | null)[] | null = null;
  if (round.row !== null) {
    const shown = scored ? round.row.length : round.revealed;
    revealedOrder = round.row.map((_, i) => (i < shown ? (round.judgeOrder?.[i] ?? null) : null));
  }

  return {
    index: round.index,
    tiebreak: round.tiebreak,
    judgeSeat: round.judgeSeat,
    judgePlayer: round.judgePlayer,
    playingSeats: round.playingSeats.slice(),
    cardsEach: round.cardsEach,
    phase: round.phase,
    flip: round.flip,
    lensOptions: isJudge && round.phase === 'lens' ? round.lensOptions.slice() : [],
    lens: round.lens,
    pickedSeats,
    mulligans: round.mulligans.slice(),
    doubleDowns: round.doubleDowns.slice(),
    row: round.row === null ? null : round.row.slice(),
    judgeOrder: round.judgeOrder !== null && (isJudge || scored) ? round.judgeOrder.slice() : null,
    revealedOrder,
    guess: round.guess === null ? null : round.guess.slice(),
    guessMove: round.phase === 'guess' && round.guessMove ? { ...round.guessMove } : null,
    // Only a guess that is still open has a clock running. A finished round's is of no use.
    guessEndsAt: round.phase === 'guess' ? (round.guessEndsAt ?? null) : null,
    guessLocked: round.guessLocked,
    owners,
    scores: scored && round.scores !== null ? clone(round.scores) : null,
  };
}

function standardView(game: Game, play: StandardPlay, viewer: PlayerId | null): StandardPlayView {
  const seatIndex = seatOf(play, viewer);
  const seat = seatIndex === null ? undefined : play.seats[seatIndex];
  const role = roleOf(play, viewer);
  const round = play.round;

  const tokensInPlay = game.status === 'playing' && role === 'player' && !game.lobby.options.casual && !round.tiebreak;
  const hasPicked = seatIndex !== null && round.picks[seatIndex] !== undefined;
  const cardsFaceUp = round.phase === 'lock' || round.phase === 'guess' || round.phase === 'reveal';

  return {
    mode: play.mode,
    seats: play.seats.map((s) => ({
      name: s.name,
      members: s.members.slice(),
      score: s.score,
      doubleDownUsed: s.doubleDownUsed,
      mulliganUsed: s.mulliganUsed,
    })),
    totalRounds: play.judgeOrder.length,
    round: standardRoundView(round, viewer, seatIndex),
    // Finished rounds hold nothing secret any more.
    history: play.history.map((past) => standardRoundView(past, viewer, seatIndex)),
    winners: play.winners === null ? null : play.winners.slice(),
    you: {
      role,
      seat: seatIndex,
      hand: seat === undefined ? [] : seat.hand.slice(),
      picks: seatIndex === null ? null : (round.picks[seatIndex]?.slice() ?? null),
      canMulligan: tokensInPlay && seat !== undefined && !seat.mulliganUsed && round.phase === 'pick' && !hasPicked,
      canDoubleDown: tokensInPlay && seat !== undefined && !seat.doubleDownUsed && cardsFaceUp && round.revealed === 0,
    },
  };
}

function h2hRoundView(round: H2HRound, viewer: PlayerId | null): H2HRoundView {
  const isJudge = viewer !== null && viewer === round.judge;
  const scored = round.phase === 'scored';
  return {
    index: round.index,
    extra: round.extra,
    judge: round.judge,
    guesser: round.guesser,
    phase: round.phase,
    lensOptions: isJudge && round.phase === 'lens' ? round.lensOptions.slice() : [],
    lens: round.lens,
    cards: round.cards.slice(),
    judgeOrder: round.judgeOrder !== null && (isJudge || scored) ? round.judgeOrder.slice() : null,
    guess: round.guess.slice(),
    firstGuess: round.firstGuess === null ? null : round.firstGuess.slice(),
    firstCount: round.firstCount,
    secondCount: round.secondCount,
    perfect: round.perfect,
    points: round.points,
  };
}

function h2hView(game: Game, play: H2HPlay, viewer: PlayerId | null): H2HPlayView {
  const round = play.round;
  const role = viewer !== null && viewer === round.judge ? 'judge' : viewer !== null && viewer === round.guesser ? 'guesser' : 'spectator';
  return {
    mode: 'h2h',
    scoring: play.scoring,
    players: [play.players[0], play.players[1]],
    scores: [play.scores[0], play.scores[1]],
    totalRounds: game.rules.h2h.rounds,
    round: h2hRoundView(round, viewer),
    history: play.history.map((past) => h2hRoundView(past, viewer)),
    result: clone(play.result),
    you: { role },
  };
}

/**
 * The view for one device. `viewer` is null (or an id that isn't in the game) for a device that
 * hasn't joined or claimed a player: it gets the spectator view. `connected` is who has a live
 * connection right now.
 */
export function viewFor(game: Game, viewer: PlayerId | null, connected: ReadonlySet<PlayerId>): GameView {
  const me = viewer === null ? undefined : game.players.find((player) => player.id === viewer);
  const id = me === undefined ? null : me.id;
  const play = game.play;

  return {
    code: game.code,
    version: game.version,
    status: game.status,
    hostId: game.hostId,
    players: game.players.map((player) => ({
      id: player.id,
      name: player.name,
      connected: connected.has(player.id),
      // Only a bot carries the mark, so a person's entry is what it always was.
      ...(player.bot === true ? { bot: true } : {}),
    })),
    you: id === null ? null : { id, isHost: game.hostId === id },
    lobby: {
      options: { ...game.lobby.options },
      mode: modeForPlayerCount(game.players.length, game.rules),
      teams: game.lobby.teams.map((team) => team.slice()),
      firstJudge: game.lobby.firstJudge,
      startBlockedBy: startBlockedBy(game),
    },
    // A game stored before the table's timer has no number for it: a device is always given one.
    rules: { ...clone(game.rules), guessSeconds: guessSecondsOf(game) },
    play: play === null ? null : play.mode === 'h2h' ? h2hView(game, play, id) : standardView(game, play, id),
  };
}
