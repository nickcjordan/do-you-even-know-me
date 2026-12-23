// Head to Head: Lens, lock in, guess, the count, second guess, reveal, scored.
// Every round is a Love It round, and the app does the counting.

import type { CardId, GameView, H2HPlayView, LensId } from '@dykm/engine';
import { useState } from 'react';
import type { ReactNode } from 'react';
import { Box } from '../components/Box';
import { ActionBar } from '../components/Chrome';
import { ConfirmButton } from '../components/Confirm';
import { Icon } from '../components/Icon';
import { PlaceList, RankList } from '../components/RankList';
import { AwayNote, WaitingOn } from './Away';
import type { GameActions } from './helpers';
import { hostName, isHost, playerName, plural, possessive } from './helpers';
import { LensChoices, Phase, Prompt, useLocalOrder, useSharedOrder } from './parts';
import { h2hSlots } from './Recap';
import { RULE } from './rulesText';

export interface H2HGameProps {
  view: GameView;
  play: H2HPlayView;
  actions: GameActions;
  syncKey: string;
}

export function H2HGame(props: H2HGameProps) {
  switch (props.play.round.phase) {
    case 'lens':
      return <LensPhase {...props} />;
    case 'lock':
      return <LockPhase {...props} />;
    case 'guess':
      return <GuessPhase {...props} second={false} />;
    case 'second':
      return <GuessPhase {...props} second />;
    case 'reveal':
      return <RevealPhase {...props} />;
    case 'scored':
      return <ScoredPhase {...props} />;
  }
}

function read(view: GameView, play: H2HPlayView) {
  const round = play.round;
  return {
    round,
    role: play.you.role,
    judge: playerName(view, round.judge),
    guesser: playerName(view, round.guesser),
    cards: view.rules.h2h.cards,
  };
}

/** The count, said big: how many are in the right spot, never which ones. */
function Count({ count, of, children }: { count: number; of: number; children?: ReactNode }) {
  return (
    <Box tab="The count" icon="list">
      <div className="count">
        <span className="count__number">{count}</span>
        <div className="count__text">
          <p className="strong">of {of} in the right spot</p>
          {children}
        </div>
      </div>
    </Box>
  );
}

// ---------------------------------------------------------------------------
// Lens
// ---------------------------------------------------------------------------

function LensPhase({ view, play, actions }: H2HGameProps) {
  const { round, role, judge } = read(view, play);
  const [choice, setChoice] = useState<LensId | null>(null);
  const picked = choice !== null && round.lensOptions.includes(choice) ? choice : null;
  if (role === 'judge') {
    return (
      <Phase
        title="You’re the Judge"
        lead="Pick your favorite Lens, and read it out loud."
        note={RULE.h2hLoveIt}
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
    <Phase title={`${judge} is the Judge`} note={RULE.h2hLoveIt}>
      <WaitingOn view={view}>Waiting for {judge} to pick a Lens.</WaitingOn>
    </Phase>
  );
}

// ---------------------------------------------------------------------------
// Lock in
// ---------------------------------------------------------------------------

function LockPhase(props: H2HGameProps) {
  const { view, play } = props;
  const { round, role, judge } = read(view, play);
  if (role === 'judge') return <JudgeLock {...props} />;
  return (
    <Phase title="The cards are face up">
      <WaitingOn view={view}>
        {judge} is deciding their order. Nobody talks about the cards until {judge} locks in.
      </WaitingOn>
      <Prompt judge={judge} flip="love" lens={round.lens} />
      <PlaceList label="The cards in play" slots={round.cards.map((card) => ({ card }))} />
    </Phase>
  );
}

function JudgeLock({ view, play, actions }: H2HGameProps) {
  const { round } = read(view, play);
  const [order, setOrder] = useLocalOrder(round.cards);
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
      <Prompt judge="you" flip="love" lens={round.lens} />
      <RankList order={order} onChange={setOrder} flip="love" />
    </Phase>
  );
}

// ---------------------------------------------------------------------------
// Guess and second guess
// ---------------------------------------------------------------------------

function GuessPhase(props: H2HGameProps & { second: boolean }) {
  const { view, play, second } = props;
  const { round, role, judge, guesser, cards } = read(view, play);
  if (role === 'guesser') return <GuesserGuess {...props} />;

  const count =
    second && round.firstCount !== null ? (
      <Count count={round.firstCount} of={cards}>
        <p className="small">{RULE.secondGuess}</p>
      </Count>
    ) : null;

  return (
    <Phase title={second ? `${guesser} gets a second guess` : `${guesser} is guessing`}>
      {role === 'judge' ? <AwayNote view={view} /> : null}
      {count}
      <PlaceList
        label={`${possessive(guesser)} guess so far`}
        flip="love"
        slots={round.guess.map((card) => ({ card }))}
      />
      {role === 'judge' && round.judgeOrder ? (
        <details className="peek">
          <summary>Peek at your own order</summary>
          <PlaceList label="Your order" flip="love" slots={round.judgeOrder.map((card) => ({ card }))} />
        </details>
      ) : null}
      {role === 'spectator' ? (
        <WaitingOn view={view}>
          {guesser} is putting the cards in the order they think {judge} chose.
        </WaitingOn>
      ) : null}
    </Phase>
  );
}

function GuesserGuess({ view, play, actions, syncKey, second }: H2HGameProps & { second: boolean }) {
  const { round, judge, cards } = read(view, play);
  const [order, setOrder] = useSharedOrder(round.guess, syncKey, (next: CardId[]) =>
    actions.act({ type: 'setGuess', order: next }),
  );
  return (
    <Phase
      title={second ? 'Your second guess' : 'Your guess'}
      lead={
        second
          ? 'You can rearrange any cards, or leave the row alone.'
          : `Put the cards in the order you think ${judge} chose, lowest to highest.`
      }
      actions={
        <ActionBar>
          <ConfirmButton
            title={second ? 'Lock in your second guess?' : 'Lock in your guess?'}
            body={
              <p>
                {second
                  ? 'This one counts for points.'
                  : 'You’ll see how many are in the right spot, then get a second guess.'}
              </p>
            }
            confirmLabel="Lock it in"
            cancelLabel="Keep sorting"
            onConfirm={() => actions.act({ type: 'submitGuess' })}
          >
            <Icon name="lock" size={20} />
            {second ? 'Lock in my second guess' : 'Lock in my guess'}
          </ConfirmButton>
        </ActionBar>
      }
    >
      {second && round.firstCount !== null ? (
        <Count count={round.firstCount} of={cards}>
          <p className="small">That’s how many, but not which ones.</p>
        </Count>
      ) : null}
      <Prompt judge={judge} flip="love" lens={round.lens} />
      {/* The Guesser read the cards while the Judge was sorting, so the rows go without descriptions. */}
      <RankList order={order} onChange={setOrder} flip="love" dense />
      {second ? null : <p className="note">{RULE.bonusPoint}</p>}
    </Phase>
  );
}

// ---------------------------------------------------------------------------
// Reveal
// ---------------------------------------------------------------------------

function RevealPhase({ view, play, actions }: H2HGameProps) {
  const { round, role, judge, guesser, cards } = read(view, play);
  const count = round.perfect ? cards : (round.secondCount ?? 0);
  return (
    <Phase
      title={round.perfect ? 'A perfect first guess' : 'The second count'}
      actions={
        role === 'judge' ? (
          <ActionBar>
            <button type="button" className="btn btn--wide" onClick={() => actions.act({ type: 'reveal', all: true })}>
              Show my real order
            </button>
          </ActionBar>
        ) : undefined
      }
    >
      <Count count={count} of={cards}>
        {round.perfect ? (
          <p className="small">
            All {cards} right on the first guess, so there’s no second guess, and{' '}
            {role === 'guesser' ? 'you score' : `${guesser} scores`} a bonus point.
          </p>
        ) : null}
      </Count>
      {role === 'judge' ? null : <WaitingOn view={view}>Waiting for {judge} to show their real order.</WaitingOn>}
      <section className="stack stack--tight">
        <h2 className="heading">{role === 'guesser' ? 'Your guess' : `${possessive(guesser)} guess`}</h2>
        <PlaceList label="The guess" flip="love" slots={round.guess.map((card) => ({ card }))} />
      </section>
    </Phase>
  );
}

// ---------------------------------------------------------------------------
// Scored
// ---------------------------------------------------------------------------

function ScoredPhase({ view, play, actions }: H2HGameProps) {
  const { round, role, judge, guesser, cards } = read(view, play);
  const points = round.points ?? 0;
  const who = role === 'guesser' ? 'You' : guesser;
  const mayContinue = role === 'judge' || isHost(view);
  const lastRound = round.index + 1 >= play.totalRounds;
  const host = hostName(view);
  const waitingOn = judge === host ? judge : `${judge} or ${host}`;

  const slots = h2hSlots(round, who);

  return (
    <Phase
      title={round.extra ? 'Extra round score' : `Round ${round.index + 1} score`}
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
      <Box tab="This round" icon="list">
        <div className="count">
          <span className="count__number">+{points}</span>
          <div className="count__text">
            <p className="strong">
              {play.scoring === 'together'
                ? role === 'spectator'
                  ? 'for the two of them'
                  : 'for the two of you'
                : role === 'guesser'
                  ? 'for you'
                  : `for ${guesser}`}
            </p>
            <p className="small">
              {round.perfect
                ? `All ${cards} right on the first guess: ${plural(cards, 'point')}, plus the bonus point.`
                : `${plural(round.secondCount ?? 0, 'card')} in the right spot on the second count.`}
            </p>
          </div>
        </div>
      </Box>
      {round.extra ? <p className="note">{RULE.versusTie}</p> : null}
      <section className="stack stack--tight">
        <h2 className="heading">{role === 'judge' ? 'Your real order' : `${possessive(judge)} real order`}</h2>
        <PlaceList label="The Judge’s real order" flip="love" slots={slots} />
      </section>
    </Phase>
  );
}
