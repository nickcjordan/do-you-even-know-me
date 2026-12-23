// Pieces the game screens share: the phase layout, the prompt line, the Lens line, the hand,
// and the small state hooks for an order being sorted.

import type { CardId, Flip, GameView, LensId } from '@dykm/engine';
import { useEffect, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { cardInfo, lensInfo } from '../cards';
import { LensCard, MainCard } from '../components/Card';
import { ConfirmButton } from '../components/Confirm';
import { Icon } from '../components/Icon';
import { Token } from '../components/Token';
import type { GameActions } from './helpers';
import { flipVerb } from './helpers';
import { HouseRuleNote } from './HouseRules';
import { RULE } from './rulesText';

interface PhaseProps {
  title: ReactNode;
  lead?: ReactNode;
  /** An italic aside, in the rulebook's note style. */
  note?: ReactNode;
  children?: ReactNode;
  /** The action bar, pinned under the content. */
  actions?: ReactNode;
}

/** One screen of the game: a title, a line saying what to do, the content, the main action. */
export function Phase({ title, lead, note, children, actions }: PhaseProps) {
  return (
    <>
      <main className="phase">
        <div className="phase__head">
          <h1 className="title">{title}</h1>
          {lead ? <p className="lead">{lead}</p> : null}
          {note ? <p className="note">{note}</p> : null}
        </div>
        {children}
      </main>
      {actions}
    </>
  );
}

/** A quiet line for the people who are waiting on someone else. */
export function Waiting({ children }: { children: ReactNode }) {
  return (
    <p className="waiting">
      <Icon name="clock" size={18} />
      <span>{children}</span>
    </p>
  );
}

/** The Lens as one line: the gold block with the magnifier, then the phrase. */
export function LensLine({ lens }: { lens: LensId }) {
  return (
    <span className="lens-line">
      <span className="lens-line__chip">
        <Icon name="lens" from="cards" size={14} strokeWidth={2.6} />
        <span className="visually-hidden">Lens:</span>
      </span>
      <span className="lens-line__text">{lensInfo(lens).text}</span>
    </span>
  );
}

interface PromptProps {
  /** The Judge's name, or "you" on the Judge's own screen. */
  judge: string;
  flip: Flip;
  lens: LensId | null;
}

/** How a card reads in play: "Would Ana love ___, …on your birthday?" */
export function Prompt({ judge, flip, lens }: PromptProps) {
  return (
    <p className="prompt">
      Would {judge}{' '}
      <span className="prompt__flip">
        <Token kind={flip} size={22} />
        {flipVerb(flip)}
      </span>{' '}
      {/* The blank keeps its comma or question mark, so neither starts a line on its own. */}
      <span className="prompt__tail">
        <span className="prompt__blank">
          <span className="visually-hidden">blank</span>
        </span>
        {lens !== null ? ',' : '?'}
      </span>
      {lens !== null ? <> {lensInfo(lens).text}?</> : null}
    </p>
  );
}

// ---------------------------------------------------------------------------
// Picking from a set of cards
// ---------------------------------------------------------------------------

interface HandProps {
  cards: CardId[];
  selected: CardId[];
  onToggle: (card: CardId) => void;
}

/**
 * The hand: cards in a grid, each as wide as a printed card but only as tall as its words, so
 * a whole hand fits a phone screen. Tap one to pick it; a picked card gets a ring and a check.
 */
export function Hand({ cards, selected, onToggle }: HandProps) {
  return (
    <ul className="hand">
      {cards.map((card) => {
        const picked = selected.includes(card);
        return (
          <li key={card} className={`pickable${picked ? ' pickable--picked' : ''}`}>
            <MainCard id={card} shape="short" />
            <button
              type="button"
              className="pickable__hit"
              aria-pressed={picked}
              aria-label={`${picked ? 'Picked' : 'Pick'}: ${cardInfo(card).text}`}
              onClick={() => onToggle(card)}
            />
            {picked ? <PickedMark /> : null}
          </li>
        );
      })}
    </ul>
  );
}

interface LensChoicesProps {
  options: LensId[];
  selected: LensId | null;
  onSelect: (lens: LensId) => void;
}

export function LensChoices({ options, selected, onSelect }: LensChoicesProps) {
  return (
    <ul className="hand hand--lens">
      {options.map((lens) => {
        const picked = selected === lens;
        return (
          <li key={lens} className={`pickable${picked ? ' pickable--picked' : ''}`}>
            <LensCard id={lens} />
            <button
              type="button"
              className="pickable__hit"
              aria-pressed={picked}
              aria-label={`${picked ? 'Picked' : 'Pick'}: ${lensInfo(lens).text}`}
              onClick={() => onSelect(lens)}
            />
            {picked ? <PickedMark /> : null}
          </li>
        );
      })}
    </ul>
  );
}

function PickedMark() {
  return (
    <span className="pickable__mark" aria-hidden="true">
      <Icon name="check" size={18} strokeWidth={3} />
    </span>
  );
}

// ---------------------------------------------------------------------------
// Orders
// ---------------------------------------------------------------------------

function sameCards(a: CardId[], b: CardId[]): boolean {
  if (a.length !== b.length) return false;
  const set = new Set(a);
  return b.every((card) => set.has(card));
}

/**
 * An order only this device is sorting (the Judge's, before they lock in). It survives new
 * views, because other people's moves mustn't undo the Judge's sorting.
 */
export function useLocalOrder(cards: CardId[]): [CardId[], (order: CardId[]) => void] {
  const [local, setLocal] = useState<CardId[] | null>(null);
  return [local && sameCards(local, cards) ? local : cards, setLocal];
}

/** If no answer to a move has come in this long, stop waiting for one. */
const ANSWER_WITHIN_MS = 4000;

/**
 * An order the server holds and anyone may move (the table's guess, the Guesser's guess).
 *
 * A move shows here at once and is sent. Only one move is ever on its way: a move made while
 * waiting is held, and just the latest held one goes out when the answer arrives. Once
 * nothing is waiting, the server's order is the one shown.
 *
 * `syncKey` changes whenever an answer arrives: a new view, or a refused move.
 *
 * `moved` is the card that was moved to make the order. It is sent along, so the server can
 * tell everyone who moved what.
 */
export function useSharedOrder(
  serverOrder: CardId[],
  syncKey: string,
  send: (order: CardId[], moved?: CardId) => void,
): [CardId[], (order: CardId[], moved?: CardId) => void] {
  const [local, setLocal] = useState<CardId[] | null>(null);
  const flight = useRef<{
    waiting: boolean;
    held: { order: CardId[]; moved: CardId | undefined } | null;
    timer: number | undefined;
  }>({
    waiting: false,
    held: null,
    timer: undefined,
  });
  const sendRef = useRef(send);
  sendRef.current = send;

  // These two only touch refs and a state setter, so any render's copy does the same thing.
  function launch(order: CardId[], moved: CardId | undefined) {
    const f = flight.current;
    f.waiting = true;
    f.held = null;
    window.clearTimeout(f.timer);
    f.timer = window.setTimeout(answered, ANSWER_WITHIN_MS);
    sendRef.current(order, moved);
  }
  function answered() {
    const f = flight.current;
    if (!f.waiting) return;
    window.clearTimeout(f.timer);
    if (f.held) {
      launch(f.held.order, f.held.moved);
    } else {
      f.waiting = false;
      setLocal(null);
    }
  }

  // Runs when an answer arrives. `answered` is left out of the list on purpose (see above).
  useEffect(answered, [syncKey]);
  useEffect(() => {
    const f = flight.current;
    return () => window.clearTimeout(f.timer);
  }, []);

  const set = (order: CardId[], moved?: CardId) => {
    setLocal(order);
    if (flight.current.waiting) flight.current.held = { order, moved };
    else launch(order, moved);
  };
  return [local && sameCards(local, serverOrder) ? local : serverOrder, set];
}

// ---------------------------------------------------------------------------
// Double Down
// ---------------------------------------------------------------------------

/**
 * Shown exactly when the server says this seat may play its Double Down. `side` is the
 * smaller button that sits beside a screen's main one. With `view`, a game whose house rules
 * change what a Double Down does says so under the printed rule.
 */
export function DoubleDownButton({ actions, side = false, view }: { actions: GameActions; side?: boolean; view?: GameView }) {
  return (
    <ConfirmButton
      className={side ? 'btn btn--secondary' : 'btn btn--wide btn--secondary'}
      title="Play your Double Down?"
      body={
        <>
          <p>{RULE.doubleDown}</p>
          {view ? <HouseRuleNote view={view} about="doubleDown" /> : null}
          <p className="small">{RULE.onceEach}</p>
        </>
      }
      confirmLabel="Play Double Down"
      cancelLabel="Not this round"
      onConfirm={() => actions.act({ type: 'doubleDown' })}
    >
      <Token kind="dd" size={side ? 24 : 28} />
      {side ? 'Double Down' : 'Play Double Down'}
    </ConfirmButton>
  );
}
