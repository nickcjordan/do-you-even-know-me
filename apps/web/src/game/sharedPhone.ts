// One phone, several players: what a phone that is passed around may show right now.
//
// Nothing here talks to the server or to React. It takes the view this phone has (the view of
// whichever player it is showing), the list of players the phone holds, and who last tapped
// "I'm …", and says what goes on the screen:
//
//   handover   the game is waiting on a held player who hasn't taken the phone yet. The whole
//              screen says who to pass it to. Nothing of anyone's own view is drawn.
//   play       that player tapped "I'm …", and the phone is showing them: their own screen.
//   shared     a step with nothing private in it: the table's shared guess, and a round's
//              scores. There is no handover: anyone holding the phone moves the cards or taps
//              "Next round". It is drawn with nothing of the player's own in it.
//   table      the game is waiting on nobody on this phone. A neutral screen, as a spectator
//              would see it: who the game is waiting on, the scores, the row once it is face up.
//   switching  the phone is asking the server to show another player it holds. A blank moment.
//   open       the lobby and the results, where nothing is private.
//   solo       the phone holds one player, as most do. Everything is as it always was.
//
// A hand, a pick, and the Judge's order are only ever drawn in `play`, and `play` only comes
// after a tap on "I'm …" by the player being shown.

import { actingNow } from '@dykm/engine';
import type { GameView, PlayerId, StandardRoundView } from '@dykm/engine';

export interface PhoneState {
  /**
   * The player who tapped "I'm …". Their own screen may show for as long as it stays up: the
   * moment anything else is on the screen, this is forgotten (see `afterTurn`), and showing
   * them again takes another tap.
   */
  confirmed: PlayerId | null;
  /**
   * A player who asked for their own screen while the game wasn't waiting on them (to play a
   * Double Down, or to look at their cards), and the step of the game they asked in. The asking
   * ends when the step does.
   */
  asked: { player: PlayerId; step: string } | null;
}

export const NOBODY: PhoneState = { confirmed: null, asked: null };

export type PhoneTurn =
  | { kind: 'solo' }
  | { kind: 'open' }
  | { kind: 'switching'; to: PlayerId; asked: boolean }
  | { kind: 'handover'; to: PlayerId; others: PlayerId[]; asked: boolean }
  | { kind: 'play'; player: PlayerId; asked: boolean }
  | { kind: 'shared'; as: PlayerId }
  | { kind: 'table' };

/**
 * The players this phone holds who are in the game, in the game's own order. The player on
 * screen counts whether or not the stored list has them yet. Bots are nobody's to hold.
 */
export function heldHere(view: GameView, held: readonly PlayerId[]): PlayerId[] {
  const onScreen = view.you?.id;
  return view.players
    .filter((player) => player.bot !== true && (player.id === onScreen || held.includes(player.id)))
    .map((player) => player.id);
}

/** One step of the game: a phase of a round. Asking for your own screen lasts this long. */
export function stepOf(view: GameView): string {
  const round = view.play?.round;
  return `${view.status}:${round?.index ?? ''}:${round?.phase ?? ''}`;
}

/**
 * A step whose screen is the same for everyone who is up, with nothing to keep from the rest of
 * the table: the table's shared guess, where the people guessing all work on one row, and a
 * scored round, where the whole round is face up and someone taps "Next round".
 */
function isSharedStep(view: GameView): boolean {
  const play = view.play;
  if (play === null) return false;
  if (play.round.phase === 'scored') return true;
  return play.mode !== 'h2h' && play.round.phase === 'guess';
}

/** What this phone shows now. See the top of the file for what each answer means. */
export function phoneTurn(view: GameView, held: readonly PlayerId[], state: PhoneState): PhoneTurn {
  const mine = heldHere(view, held);
  const onScreen = view.you?.id ?? null;
  const first = mine[0];

  if (view.status === 'lobby') {
    // The player it was showing left or was removed. Show another one it holds.
    if (onScreen === null && first !== undefined) return { kind: 'switching', to: first, asked: false };
    return { kind: mine.length < 2 ? 'solo' : 'open' };
  }

  if (first === undefined || mine.length < 2) return { kind: 'solo' };
  if (view.play === null) return { kind: 'open' };

  if (view.status === 'finished') {
    // The results are the same for everyone. "Play again" is the host's, so show the host if
    // the host is on this phone.
    const host = view.hostId !== null && mine.includes(view.hostId) ? view.hostId : null;
    if (host !== null && host !== onScreen) return { kind: 'switching', to: host, asked: false };
    if (onScreen === null) return { kind: 'switching', to: first, asked: false };
    return { kind: 'open' };
  }

  const up = actingNow(view).filter((id) => mine.includes(id));
  // The phone is showing nobody (the player it stored isn't in this game). Any player it holds
  // will do: nothing of theirs is drawn until they say who they are.
  if (onScreen === null) return { kind: 'switching', to: up[0] ?? first, asked: false };

  const asked =
    state.asked !== null && state.asked.step === stepOf(view) && mine.includes(state.asked.player)
      ? state.asked.player
      : null;
  if (asked !== null) {
    if (state.confirmed !== asked) return { kind: 'handover', to: asked, others: [], asked: true };
    return onScreen === asked
      ? { kind: 'play', player: asked, asked: true }
      : { kind: 'switching', to: asked, asked: true };
  }

  const next = up[0];
  if (next === undefined) return { kind: 'table' };

  if (isSharedStep(view)) {
    // In the guess only the people guessing are "up", so the Judge is never the one arranging.
    return up.includes(onScreen) ? { kind: 'shared', as: onScreen } : { kind: 'switching', to: next, asked: false };
  }

  const confirmed = state.confirmed !== null && up.includes(state.confirmed) ? state.confirmed : null;
  if (confirmed === null) return { kind: 'handover', to: next, others: up.slice(1), asked: false };
  return onScreen === confirmed
    ? { kind: 'play', player: confirmed, asked: false }
    : { kind: 'switching', to: confirmed, asked: false };
}

/**
 * What the phone still remembers once `turn` is on the screen. "I'm …" lasts only while that
 * player's own screen is the one showing (or on its way). An asking lasts while it is being
 * answered.
 */
export function afterTurn(state: PhoneState, turn: PhoneTurn): PhoneState {
  const showing = turn.kind === 'play' ? turn.player : turn.kind === 'switching' ? turn.to : null;
  const confirmed = state.confirmed !== null && state.confirmed === showing ? state.confirmed : null;
  const answering = (turn.kind === 'play' || turn.kind === 'switching' || turn.kind === 'handover') && turn.asked;
  const asked = answering ? state.asked : null;
  return confirmed === state.confirmed && asked === state.asked ? state : { confirmed, asked };
}

/** Who the game is waiting on, by id, with the players on this phone left out. */
export function waitingOnOthers(view: GameView, held: readonly PlayerId[]): PlayerId[] {
  const mine = heldHere(view, held);
  return actingNow(view).filter((id) => !mine.includes(id));
}

// ---------------------------------------------------------------------------
// Views with the private parts taken out
// ---------------------------------------------------------------------------

/** A round as everyone may see it: no Lens options, no Judge's order, no "who played what". */
function publicRound(round: StandardRoundView): StandardRoundView {
  // Once a round is scored, all of it is public.
  if (round.phase === 'scored') return round;
  return { ...round, lensOptions: [], judgeOrder: null, owners: {} };
}

/**
 * Who a screen is for when it is for nobody in particular. No player has this id, so nothing on
 * such a screen says "you": a row reads "Ana's card", not "Your card", whoever the phone
 * happens to be showing.
 */
export const THE_PHONE = '(this phone)';

/**
 * The view for the neutral table screen: what a spectator gets. The viewer is nobody by name,
 * keeps whether they host, and loses their seat, hand, picks, tokens, and anything only they
 * were sent.
 */
export function tableView(view: GameView): GameView {
  const you = view.you === null ? null : { id: THE_PHONE, isHost: view.you.isHost };
  const play = view.play;
  if (play === null) return { ...view, you };
  if (play.mode === 'h2h') {
    const round = play.round;
    return {
      ...view,
      you,
      play: {
        ...play,
        round: round.phase === 'scored' ? round : { ...round, lensOptions: [], judgeOrder: null },
        you: { role: 'spectator' },
      },
    };
  }
  return {
    ...view,
    you,
    play: {
      ...play,
      round: publicRound(play.round),
      you: { role: 'spectator', seat: null, hand: [], picks: null, canMulligan: false, canDoubleDown: false },
    },
  };
}

/**
 * The view for a shared step on a shared phone, when the player it is showing is one the game
 * is waiting on.
 *
 * A scored round is the table screen with "Next round" on it. The screens offer that button to
 * the Judge and to the host, and the player being shown is one or the other, so here the phone
 * stands as the host.
 *
 * In the table's guess the viewer stays a guesser, so the row can be moved and locked, but
 * nothing that is theirs alone is left: no seat, no hand, no picks, no mark on the cards they
 * played, and no Double Down (that is on their own screen).
 */
export function sharedView(view: GameView): GameView {
  const play = view.play;
  if (play === null || view.you === null) return tableView(view);
  if (play.round.phase === 'scored') return { ...tableView(view), you: { id: THE_PHONE, isHost: true } };
  if (play.mode === 'h2h') return tableView(view);
  return {
    ...view,
    you: { id: THE_PHONE, isHost: view.you.isHost },
    play: {
      ...play,
      round: publicRound(play.round),
      you: { ...play.you, seat: null, hand: [], picks: null, canMulligan: false, canDoubleDown: false },
    },
  };
}
