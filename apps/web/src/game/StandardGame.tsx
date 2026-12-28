// Standard and Team Play: one screen per phase and role, following "Game flow decisions" in
// docs/ARCHITECTURE.md. Nothing here decides anything: each screen shows what the view holds
// and sends a command when someone taps.

import type { CardId, Flip, GameView, LensId, StandardPlayView } from '@dykm/engine';
import { useState } from 'react';
import type { ReactNode } from 'react';
import { cardInfo } from '../cards';
import { Box } from '../components/Box';
import { LensCard } from '../components/Card';
import { ActionBar } from '../components/Chrome';
import { ConfirmButton } from '../components/Confirm';
import { Icon, Mark } from '../components/Icon';
import { PlaceList, RankList } from '../components/RankList';
import type { PlaceSlot } from '../components/RankList';
import { Presence } from '../components/Presence';
import { Token, flipName } from '../components/Token';
import { AwayNote, WaitingOn } from './Away';
import type { GameActions } from './helpers';
import { flipVerb, hostName, isHost, listNames, ordinal, playerName, plural, possessive, seatName } from './helpers';
import {
  DoubleDownButton,
  Hand,
  LensChoices,
  Phase,
  Prompt,
  useLocalOrder,
  useSharedOrder,
} from './parts';
import { isAway, pickWaitingLine } from './presence';
import { RoundPoints, standardSlots } from './Recap';
import { HouseRuleNote } from './HouseRules';
import { RULE, mulliganRule } from './rulesText';
import { useCountdown } from './useCountdown';
import type { Clock } from './useCountdown';

export interface StandardGameProps {
  view: GameView;
  play: StandardPlayView;
  actions: GameActions;
  /** Changes with every new view and every refused move. */
  syncKey: string;
  /** The time on the server's clock, for the table's timer. */
  now: Clock;
}

export function StandardGame(props: StandardGameProps) {
  switch (props.play.round.phase) {
    case 'flip':
      return <FlipPhase {...props} />;
    case 'lens':
      return <LensPhase {...props} />;
    case 'pick':
      return <PickPhase {...props} />;
    case 'lock':
      return <LockPhase {...props} />;
    case 'guess':
      return <GuessPhase {...props} />;
    case 'reveal':
      return <RevealPhase {...props} />;
    case 'scored':
      return <ScoredPhase {...props} />;
  }
}

// ---------------------------------------------------------------------------
// Things every phase reads off the view
// ---------------------------------------------------------------------------

function read(view: GameView, play: StandardPlayView) {
  const round = play.round;
  const you = play.you;
  const team = play.mode === 'team';
  return {
    round,
    you,
    team,
    judge: playerName(view, round.judgePlayer),
    isJudge: you.role === 'judge',
    /** Love It is only a placeholder here: every phase after the flip has a real one. */
    flip: (round.flip ?? 'love') as Flip,
    casual: view.lobby.options.casual,
    /** "Yours" or "Your team’s", for marking this seat's cards in the row. */
    mine: team ? 'Your team’s' : 'Yours',
  };
}

/** Why this person has nothing to do this round. */
function SittingOut({ view, play }: { view: GameView; play: StandardPlayView }) {
  const { round, you, judge } = read(view, play);
  if (you.role !== 'sittingOut') return null;
  const text =
    you.seat === round.judgeSeat
      ? `${judge} is the Judge for your team, so the rest of your team sits this round out.`
      : 'You’re not in the tiebreak, so sit back and watch.';
  return <p className="callout">{text}</p>;
}

function ownerTag(play: StandardPlayView, card: CardId, mine: string): ReactNode {
  const owner = play.round.owners[card];
  if (owner === undefined || owner !== play.you.seat) return null;
  return (
    <span className="tag">
      <Icon name="star" size={16} />
      {mine}
    </span>
  );
}

// ---------------------------------------------------------------------------
// Flip
// ---------------------------------------------------------------------------

function HeartSides() {
  return (
    <div className="heart-sides" role="img" aria-label="The heart token: Love It on one side, Loathe It on the other">
      <figure className="heart-sides__side">
        <Token kind="love" size={88} />
        <figcaption className="strong">Love It</figcaption>
      </figure>
      <figure className="heart-sides__side">
        <Token kind="loathe" size={88} />
        <figcaption className="strong">Loathe It</figcaption>
      </figure>
    </div>
  );
}

function TiebreakIntro({ play }: { play: StandardPlayView }) {
  if (!play.round.tiebreak) return null;
  const tied = play.round.playingSeats.map((seat) => seatName(play, seat));
  return (
    <Box tab="Tiebreak round" icon="star" tone="neutral">
      <p>
        <strong>{listNames(tied)}</strong> are tied for the most points.
      </p>
      <ul className="bullets">
        {RULE.tiebreakSteps.map((step) => (
          <li key={step}>{step}</li>
        ))}
      </ul>
      <p className="note">{RULE.tiebreak}</p>
    </Box>
  );
}

function FlipPhase({ view, play, actions }: StandardGameProps) {
  const { judge, isJudge } = read(view, play);
  if (isJudge) {
    return (
      <Phase
        title="You’re the Judge"
        lead={RULE.flip}
        actions={
          <ActionBar>
            <button type="button" className="btn btn--wide" onClick={() => actions.act({ type: 'flip' })}>
              Flip the heart token
            </button>
          </ActionBar>
        }
      >
        <TiebreakIntro play={play} />
        <HeartSides />
      </Phase>
    );
  }
  return (
    <Phase title={`${judge} is the Judge`}>
      <WaitingOn view={view}>Waiting for {judge} to flip the heart token.</WaitingOn>
      <SittingOut view={view} play={play} />
      <TiebreakIntro play={play} />
      <HeartSides />
    </Phase>
  );
}

// ---------------------------------------------------------------------------
// Lens
// ---------------------------------------------------------------------------

/** The flip's result, said big: the token's art beside the words. */
function FlipResult({ flip }: { flip: Flip }) {
  return (
    <span className="flip-result">
      <Token kind={flip} size={56} />
      <span>It’s a {flipName(flip)} round</span>
    </span>
  );
}

function LensPhase({ view, play, actions }: StandardGameProps) {
  const { round, judge, isJudge, flip } = read(view, play);
  const [choice, setChoice] = useState<LensId | null>(null);
  const picked = choice !== null && round.lensOptions.includes(choice) ? choice : null;
  if (isJudge) {
    return (
      <Phase
        title={<FlipResult flip={flip} />}
        lead="Now pick your favorite Lens, and read it out loud."
        actions={
          <ActionBar status={picked === null ? 'Tap the Lens you want.' : undefined}>
            <button
              type="button"
              className="btn btn--wide"
              disabled={picked === null}
              onClick={() => {
                if (picked !== null) actions.act({ type: 'chooseLens', lens: picked });
              }}
            >
              Use this Lens
            </button>
          </ActionBar>
        }
      >
        <LensChoices options={round.lensOptions} selected={picked} onSelect={setChoice} />
      </Phase>
    );
  }
  return (
    <Phase title={<FlipResult flip={flip} />}>
      <WaitingOn view={view}>Waiting for {judge} to pick a Lens.</WaitingOn>
      <SittingOut view={view} play={play} />
    </Phase>
  );
}

// ---------------------------------------------------------------------------
// Pick
// ---------------------------------------------------------------------------

/** Who has picked, who played a Mulligan this round, and whose phone is away. */
function PickStatus({ view, play }: { view: GameView; play: StandardPlayView }) {
  const round = play.round;
  return (
    <Box tab="Who’s picked" icon="users">
      <ul className="people">
        {round.playingSeats.map((seat) => {
          const done = round.pickedSeats.includes(seat);
          const away = view.players.filter((player) => play.seats[seat]?.members.includes(player.id) && isAway(player));
          return (
            <li key={seat} className="people__row">
              <span className="people__name">
                {seatName(play, seat)}
                {seat === play.you.seat ? <span className="people__marks"> ({play.mode === 'team' ? 'your team' : 'you'})</span> : null}
              </span>
              {away.map((player) => (
                <Presence key={player.id} away name={play.mode === 'team' ? player.name : undefined} />
              ))}
              {round.mulligans.includes(seat) ? (
                <span className="tag tag--soft">
                  <Token kind="mul" size={20} />
                  Mulligan
                </span>
              ) : null}
              <span className="tag">
                <Mark kind={done ? 'yes' : 'wait'} />
                {done ? 'Picked' : 'Picking'}
              </span>
            </li>
          );
        })}
      </ul>
    </Box>
  );
}

function PickPhase(props: StandardGameProps) {
  const { view, play } = props;
  const { round, you, judge, isJudge, flip, team } = read(view, play);

  if (you.role === 'player' && you.picks === null) return <PickFromHand {...props} />;

  if (you.role === 'player' && you.picks !== null) {
    const one = you.picks.length === 1;
    return (
      <Phase title={team ? `Your team’s ${one ? 'card is' : 'cards are'} in` : `Your ${one ? 'card is' : 'cards are'} in`}>
        <WaitingOn view={view}>{pickWaitingLine(play)}</WaitingOn>
        <PlaceList label="The cards you played" slots={you.picks.map((card) => ({ card }))} />
        <PickStatus view={view} play={play} />
      </Phase>
    );
  }

  if (isJudge) {
    return (
      <Phase
        title="Everyone else is picking"
        lead={`They’re each picking what they think you’d ${flipVerb(flip)} most${round.lens !== null ? ' for your Lens' : ''}.`}
      >
        {round.lens !== null ? (
          <figure className="lens-show">
            <LensCard id={round.lens} />
            <figcaption className="note">Read it out loud.</figcaption>
          </figure>
        ) : null}
        <AwayNote view={view} />
        <PickStatus view={view} play={play} />
      </Phase>
    );
  }

  return (
    <Phase title="Everyone is picking">
      <WaitingOn view={view}>{pickWaitingLine(play)}</WaitingOn>
      <SittingOut view={view} play={play} />
      <PickStatus view={view} play={play} />
    </Phase>
  );
}

function PickFromHand({ view, play, actions }: StandardGameProps) {
  const { round, you, judge, flip, team } = read(view, play);
  const need = round.cardsEach;
  const [chosen, setChosen] = useState<CardId[]>([]);
  // A Mulligan swaps the whole hand, so drop anything picked from the old one.
  const selected = chosen.filter((card) => you.hand.includes(card));
  const ready = selected.length === need;

  function toggle(card: CardId) {
    if (selected.includes(card)) setChosen(selected.filter((c) => c !== card));
    // Picking one more than allowed lets go of the earliest pick.
    else setChosen([...selected, card].slice(-need));
  }

  return (
    <Phase
      title={
        need === 1
          ? `Pick the card ${judge} would ${flipVerb(flip)} most`
          : `Pick the ${need} cards ${judge} would ${flipVerb(flip)} most`
      }
      note={team ? `${RULE.whisper} Anyone on your team can play them.` : undefined}
      actions={
        <ActionBar status={`${selected.length} of ${need} picked`}>
          <ConfirmButton
            disabled={!ready}
            title={need === 1 ? 'Play this card?' : `Play these ${need} cards?`}
            body={
              <>
                <ul className="bullets">
                  {selected.map((card) => (
                    <li key={card} className="strong">
                      {cardInfo(card).text}
                    </li>
                  ))}
                </ul>
                <p className="small">Picks are final.</p>
              </>
            }
            confirmLabel={need === 1 ? 'Play it' : 'Play them'}
            cancelLabel="Keep choosing"
            onConfirm={() => actions.act({ type: 'pick', cards: selected })}
          >
            {need === 1 ? 'Play this card' : 'Play these cards'}
          </ConfirmButton>
        </ActionBar>
      }
    >
      <Prompt judge={judge} flip={flip} lens={round.lens} />
      <Hand cards={you.hand} selected={selected} onToggle={toggle} />
      {you.canMulligan ? (
        <div className="power-offer">
          <Token kind="mul" size={44} />
          <div className="power-offer__text">
            <p className="strong">Don’t like your hand?</p>
            <p className="small">{mulliganRule(view.rules)}</p>
            <HouseRuleNote view={view} about="mulligan" />
          </div>
          <ConfirmButton
            className="btn btn--secondary btn--small"
            title="Play your Mulligan?"
            body={
              <>
                <p>{mulliganRule(view.rules)}</p>
                <HouseRuleNote view={view} about="mulligan" />
                <p className="small">{RULE.onceEach}</p>
              </>
            }
            confirmLabel="Play Mulligan"
            cancelLabel="Keep my hand"
            onConfirm={() => actions.act({ type: 'mulligan' })}
          >
            Play Mulligan
          </ConfirmButton>
        </div>
      ) : null}
    </Phase>
  );
}

// ---------------------------------------------------------------------------
// Lock in
// ---------------------------------------------------------------------------

function LockPhase(props: StandardGameProps) {
  const { view, play, actions } = props;
  const { round, you, judge, isJudge, flip, mine } = read(view, play);
  const row = round.row ?? [];

  if (isJudge) return <JudgeLock {...props} />;

  return (
    <Phase
      title="The cards are face up"
      actions={
        you.canDoubleDown ? (
          <ActionBar>
            <DoubleDownButton actions={actions} view={view} />
          </ActionBar>
        ) : undefined
      }
    >
      <WaitingOn view={view}>
        {judge} is deciding their order. Nobody talks about the cards until {judge} locks in.
      </WaitingOn>
      <SittingOut view={view} play={play} />
      <Prompt judge={judge} flip={flip} lens={round.lens} />
      <PlaceList
        label="The cards in play"
        slots={row.map((card) => ({ card, meta: ownerTag(play, card, mine) }))}
      />
    </Phase>
  );
}

function JudgeLock({ view, play, actions }: StandardGameProps) {
  const { round, flip } = read(view, play);
  const [order, setOrder] = useLocalOrder(round.row ?? []);
  return (
    <Phase
      title="Put them in your order"
      lead={RULE.lockIn}
      actions={
        <ActionBar>
          <ConfirmButton
            title="Lock in this order?"
            body={<p>Your order is final.</p>}
            confirmLabel="Lock in"
            cancelLabel="Keep sorting"
            onConfirm={() => actions.act({ type: 'lock', order })}
          >
            <Icon name="lock" size={20} />
            Lock in
          </ConfirmButton>
        </ActionBar>
      }
    >
      <Prompt judge="you" flip={flip} lens={round.lens} />
      <RankList order={order} onChange={setOrder} flip={flip} />
      <p className="note">{RULE.highest}</p>
    </Phase>
  );
}

// ---------------------------------------------------------------------------
// The table's guess
// ---------------------------------------------------------------------------

/** What the screens say once the table's time has run out. The server says the same to a late move. */
const TIMES_UP = 'Time’s up. The row stays as it is.';

function GuessPhase(props: StandardGameProps) {
  const { view, play, now } = props;
  const { round, you, judge, isJudge, flip } = read(view, play);
  const guess = round.guess ?? round.row ?? [];
  // The clock itself is in the strip at the top of the screen (GameScreen). Here it is only
  // read to know when it has run out. null in a game with no timer.
  const left = useCountdown(round.guessEndsAt, now);

  if (you.role === 'player') return <TableGuess {...props} left={left} />;

  return (
    <Phase
      title="The table is guessing"
      lead={left === 0 ? TIMES_UP : undefined}
      note={isJudge ? RULE.dontReact : undefined}
    >
      {isJudge ? (
        <AwayNote view={view} />
      ) : (
        <WaitingOn view={view}>Everyone else is putting the cards in the order they think {judge} chose.</WaitingOn>
      )}
      <SittingOut view={view} play={play} />
      <LastMove view={view} play={play} />
      <PlaceList label="The table’s guess so far" flip={flip} slots={guess.map((card) => ({ card }))} />
      {left !== null ? <p className="note">{RULE.timesUp}</p> : null}
      {isJudge && round.judgeOrder ? (
        <details className="peek">
          <summary>Peek at your own order</summary>
          <PlaceList label="Your order" flip={flip} slots={round.judgeOrder.map((card) => ({ card }))} />
        </details>
      ) : null}
    </Phase>
  );
}

/** `left` is the seconds left on the table's timer, or null in a game with no timer. */
function TableGuess({ view, play, actions, syncKey, left }: StandardGameProps & { left: number | null }) {
  const { round, you, judge, flip, mine } = read(view, play);
  const timesUp = left === 0;
  const [order, setOrder] = useSharedOrder(round.guess ?? round.row ?? [], syncKey, (next, moved) =>
    actions.act(moved === undefined ? { type: 'setGuess', order: next } : { type: 'setGuess', order: next, moved }),
  );
  const lock = (
    <ConfirmButton
      title="Lock the table’s guess?"
      body={<p>Check that everyone’s happy with it. Once it’s locked, it’s time for the Reveal.</p>}
      confirmLabel="Lock it in"
      cancelLabel="Not yet"
      onConfirm={() => actions.act({ type: 'submitGuess' })}
    >
      {you.canDoubleDown ? null : <Icon name="lock" size={20} />}
      {you.canDoubleDown ? 'Lock the guess' : 'Lock the table’s guess'}
    </ConfirmButton>
  );
  return (
    <Phase
      title="The table’s guess"
      lead={timesUp ? TIMES_UP : `Together, put the cards in the order you think ${judge} chose, lowest to highest.`}
      actions={
        // The guess locks itself a moment after the time runs out. The button stays for locking it early.
        <ActionBar status={timesUp ? 'Locking the table’s guess.' : undefined}>
          {you.canDoubleDown ? (
            // Side by side, so the two buttons take one line of the screen and not two.
            <div className="action-bar__row action-bar__row--side">
              <DoubleDownButton actions={actions} view={view} side />
              {lock}
            </div>
          ) : (
            lock
          )}
        </ActionBar>
      }
    >
      <LastMove view={view} play={play} />
      {/* Everyone read the cards while the Judge was sorting, so the rows go without descriptions. */}
      <RankList
        order={order}
        onChange={setOrder}
        flip={flip}
        meta={(card) => ownerTag(play, card, mine)}
        dense
        // Out of time: the same row, with nothing left to move it by.
        locked={timesUp}
      />
      {left !== null ? <p className="note">{RULE.timesUp}</p> : null}
      <p className="note">{RULE.cantAgree}</p>
    </Phase>
  );
}

/**
 * Who last moved a card in the table's guess. Until someone has, it says that the row is
 * shared, which is the same news.
 */
function LastMove({ view, play }: { view: GameView; play: StandardPlayView }) {
  const move = play.round.guessMove;
  if (play.you.role !== 'player' && !move) return null;
  return (
    <p className="last-move" aria-live="polite">
      {move ? (
        <>
          <strong>{move.by === view.you?.id ? 'You' : playerName(view, move.by)}</strong> moved{' '}
          <strong>{cardInfo(move.card).text}</strong>.
        </>
      ) : (
        'Everyone sees this same order, and anyone can move a card.'
      )}
    </p>
  );
}

// ---------------------------------------------------------------------------
// Reveal
// ---------------------------------------------------------------------------

/** Under a card in the Judge's order: did the table have it in this spot? */
function tableTag(guess: CardId[] | null, card: CardId, index: number, bonus: number): ReactNode {
  if (!guess) return null;
  const guessed = guess.indexOf(card);
  if (guessed === index) {
    return (
      <span className="tag">
        <Mark kind="yes" size={18} />
        The table had it right: +{bonus}
      </span>
    );
  }
  return (
    <span className="tag tag--soft">
      <Mark kind="no" size={18} />
      {guessed >= 0 ? `The table had it ${ordinal(guessed + 1)}` : 'Not where the table had it'}
    </span>
  );
}

function RevealPhase({ view, play, actions }: StandardGameProps) {
  const { round, you, judge, isJudge, flip, mine } = read(view, play);
  const shown = round.revealedOrder ?? (round.row ?? []).map(() => null);
  const left = shown.filter((card) => card === null).length;
  const slots: PlaceSlot[] = shown.map((card, index) => ({
    card,
    meta:
      card === null ? null : (
        <span className="tags">
          {tableTag(round.guess, card, index, view.rules.tableBonus)}
          {ownerTag(play, card, mine)}
        </span>
      ),
  }));

  let bar: ReactNode;
  if (isJudge && left > 0) {
    bar = (
      <ActionBar status={`${plural(left, 'card')} still to show`}>
        <div className="action-bar__row">
          <button type="button" className="btn" onClick={() => actions.act({ type: 'reveal', all: false })}>
            Show the next card
          </button>
          <button type="button" className="btn btn--secondary" onClick={() => actions.act({ type: 'reveal', all: true })}>
            Show all
          </button>
        </div>
      </ActionBar>
    );
  } else if (you.canDoubleDown) {
    bar = (
      <ActionBar status="Last chance: Double Down is off the table once the first card is shown.">
        <DoubleDownButton actions={actions} view={view} />
      </ActionBar>
    );
  }

  return (
    <Phase
      title="The Reveal"
      lead={isJudge ? 'Show your real order, one card at a time or all at once.' : undefined}
      note={isJudge ? RULE.explain : undefined}
      actions={bar}
    >
      {isJudge ? null : <WaitingOn view={view}>{judge} is showing their real order.</WaitingOn>}
      <section className="stack stack--tight">
        <h2 className="heading">{isJudge ? 'Your real order' : `${possessive(judge)} real order`}</h2>
        <PlaceList label="The Judge’s real order" flip={flip} slots={slots} />
      </section>
      {round.guess ? (
        <section className="stack stack--tight">
          <h2 className="heading">The table’s guess</h2>
          <PlaceList label="The table’s guess" flip={flip} slots={round.guess.map((card) => ({ card }))} />
        </section>
      ) : null}
    </Phase>
  );
}

// ---------------------------------------------------------------------------
// Scored
// ---------------------------------------------------------------------------

function ScoredPhase({ view, play, actions }: StandardGameProps) {
  const { round, judge, isJudge, flip } = read(view, play);
  const lastRound = round.tiebreak || round.index + 1 >= play.totalRounds;
  const mayContinue = isJudge || isHost(view);

  const host = hostName(view);
  const waitingOn = judge === host ? judge : `${judge} or ${host}`;

  return (
    <Phase
      title={round.tiebreak ? 'The tiebreak is settled' : `Round ${round.index + 1} scores`}
      lead={round.tiebreak ? 'The highest card wins. Tiebreak places add no points.' : undefined}
      actions={
        <ActionBar
          status={
            mayContinue ? undefined : (
              <>
                Waiting for {waitingOn} to keep things moving.
                <AwayNote view={view} inline />
              </>
            )
          }
        >
          {mayContinue ? (
            <button type="button" className="btn btn--wide" onClick={() => actions.act({ type: 'nextRound' })}>
              {lastRound ? 'See the results' : 'Next round'}
            </button>
          ) : null}
        </ActionBar>
      }
    >
      <section className="stack stack--tight">
        <h2 className="heading">{isJudge ? 'Your order' : `${possessive(judge)} order`}</h2>
        <PlaceList label="The Judge’s order, with who played each card" flip={flip} slots={standardSlots(view, play, round)} />
      </section>

      {round.tiebreak ? null : (
        <Box tab="Points this round" icon="list">
          <RoundPoints view={view} play={play} round={round} totals />
        </Box>
      )}
    </Phase>
  );
}

