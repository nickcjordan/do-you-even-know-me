// The game on a phone that seats more than one player. It wraps GameScreen: a phone with one
// player gets GameScreen untouched, and a shared phone gets the pass-the-phone flow worked out
// in sharedPhone.ts. Nobody's own screen is drawn until that player taps "I'm …".

import '../styles/shared-phone.css';

import type { GameView, PlayerId } from '@dykm/engine';
import { useEffect, useRef, useState } from 'react';
import type { ComponentProps, ReactNode } from 'react';
import { ActionBar, SiteBar, TopStack } from '../components/Chrome';
import { Icon } from '../components/Icon';
import { keepHeld, rememberHeld, useHeld } from '../net/heldStore';
import { GameScreen } from './GameScreen';
import { GuessTimer } from './GuessTimer';
import { listNames, playerName, possessive } from './helpers';
import { Phase, Waiting } from './parts';
import {
  NOBODY,
  afterTurn,
  heldHere,
  phoneTurn,
  sharedView,
  stepOf,
  tableView,
  waitingOnOthers,
  type PhoneState,
} from './sharedPhone';
import { guessEndsAt, useTimeUp } from './useCountdown';

type ScreenProps = ComponentProps<typeof GameScreen>;

/** How long to wait for the server to switch players before asking again. */
const ASK_AGAIN_MS = 4000;

/**
 * Keeps the phone's list of held players in step with the game: whoever it is showing is on
 * the list, and a held player who has left the game comes off it.
 */
function useHeldInStep(view: GameView): PlayerId[] {
  const held = useHeld(view.code);
  const seen = useRef(new Set<PlayerId>());
  const first = useRef(true);
  const people = view.players
    .filter((player) => player.bot !== true)
    .map((player) => player.id)
    .join(' ');
  const you = view.you?.id;

  useEffect(() => {
    const here = new Set(people === '' ? [] : people.split(' '));
    // A player this phone was only just told it holds may not be in this view yet: the answer
    // to "Add someone on this phone" can arrive a view ahead of the game it is in. So once the
    // phone is under way, a held player is dropped only after the game has shown them and then
    // stopped showing them. The first view is the exception: nothing is on its way then.
    const sure = first.current;
    first.current = false;
    keepHeld(view.code, (id) => here.has(id) || (!sure && !seen.current.has(id)));
    for (const id of here) seen.current.add(id);
    if (you !== undefined && here.has(you)) rememberHeld(view.code, you);
  }, [view.code, people, you]);

  return held;
}

/** What the player being handed the phone is up for, in a line. */
function whyUp(view: GameView, id: PlayerId): string {
  const name = playerName(view, id);
  const play = view.play;
  if (play === null) return '';
  if (play.mode === 'h2h') {
    switch (play.round.phase) {
      case 'lens':
        return `${name} is the Judge this round.`;
      case 'lock':
        return `${name} puts the cards in order.`;
      case 'guess':
        return `${name} guesses the order.`;
      case 'second':
        return `${name} gets a second guess.`;
      case 'reveal':
        return `${name} shows the real order.`;
      case 'scored':
        return `${name} can start the next round.`;
    }
  }
  switch (play.round.phase) {
    case 'flip':
      return `${name} is the Judge this round.`;
    case 'lens':
      return `${name} picks a Lens.`;
    case 'pick':
      return `${name} picks what to play.`;
    case 'lock':
      return `${name} puts the cards in order.`;
    case 'guess':
      return `${name} joins the table’s guess.`;
    case 'reveal':
      return `${name} shows the real order.`;
    case 'scored':
      return `${name} can start the next round.`;
  }
}

/** The page frame for a screen that stands in for the game: the bar, the notices, and a phase. */
function Takeover({ props, children }: { props: ScreenProps; children: ReactNode }) {
  const { view, conn = 'open', notice = null, onDismissNotice, now = Date.now } = props;
  const mode = view.status === 'lobby' ? view.lobby.mode : (view.play?.mode ?? null);
  return (
    <div className="page page--game" data-mode={mode ?? 'neutral'}>
      <SiteBar code={view.code} />
      <TopStack conn={conn} notice={notice} onDismiss={onDismissNotice}>
        {/* The table's time keeps running while the phone changes hands. */}
        <GuessTimer view={view} now={now} />
      </TopStack>
      {children}
    </div>
  );
}

interface OwnScreensProps {
  view: GameView;
  mine: PlayerId[];
  onAsk: (id: PlayerId) => void;
}

/** A way to your own screen when the game isn't waiting on you: your cards, or a Double Down. */
function OwnScreens({ view, mine, onAsk }: OwnScreensProps) {
  return (
    <div className="phone-note__own">
      <span className="phone-note__label">See your own screen:</span>
      {mine.map((id) => (
        <button key={id} type="button" className="btn btn--secondary btn--small" onClick={() => onAsk(id)}>
          {playerName(view, id)}
        </button>
      ))}
    </div>
  );
}

export function PhoneScreen(props: ScreenProps) {
  const { view, actions, conn = 'open', now = Date.now } = props;
  // When the table's time runs out, this phone says so for the player it is showing: the Judge
  // and a teammate sitting out as well as the people guessing. It is done here, around every
  // screen, so a phone that is being passed along or is showing the neutral table still does it.
  // A device that is only watching has no player to say it for.
  useTimeUp(view.you !== null ? guessEndsAt(view) : null, now, actions.timeUp);
  const held = useHeldInStep(view);
  const [state, setState] = useState<PhoneState>(NOBODY);
  const turn = phoneTurn(view, held, state);

  // "I'm …" is forgotten as soon as anything but that player's own screen is up.
  const settled = afterTurn(state, turn);
  if (settled !== state) setState(settled);

  // Ask the server to show another held player, and ask again if no answer comes.
  const switchTo = turn.kind === 'switching' ? turn.to : null;
  const claim = useRef(actions.claim);
  claim.current = actions.claim;
  useEffect(() => {
    if (switchTo === null || conn !== 'open') return;
    claim.current(switchTo);
    const timer = window.setInterval(() => claim.current(switchTo), ASK_AGAIN_MS);
    return () => window.clearInterval(timer);
  }, [switchTo, conn]);

  if (turn.kind === 'solo') return <GameScreen {...props} />;
  // The lobby is the same for everyone. The results are too, drawn without a seat of their own.
  if (turn.kind === 'open') {
    return <GameScreen {...props} view={view.status === 'finished' ? tableView(view) : view} />;
  }

  const mine = heldHere(view, held);
  const name = (id: PlayerId): string => playerName(view, id);
  const confirm = (id: PlayerId): void => setState((was) => ({ ...was, confirmed: id }));
  const ask = (id: PlayerId): void => setState({ confirmed: null, asked: { player: id, step: stepOf(view) } });
  const hide = (): void => setState(NOBODY);

  if (turn.kind === 'switching') {
    return (
      <Takeover props={props}>
        <Phase title="One moment">
          <Waiting>
            {state.confirmed === turn.to ? `Getting ${possessive(name(turn.to))} screen.` : 'Getting the next screen.'}
          </Waiting>
        </Phase>
      </Takeover>
    );
  }

  if (turn.kind === 'handover') {
    const to = name(turn.to);
    return (
      <Takeover props={props}>
        <Phase
          title={`Pass the phone to ${to}`}
          lead={turn.asked ? `${to} asked to see their own screen.` : whyUp(view, turn.to)}
          actions={
            <ActionBar status={`Only ${to} should see the next screen.`}>
              <button type="button" className="btn btn--wide" onClick={() => confirm(turn.to)}>
                I’m {to}
              </button>
            </ActionBar>
          }
        >
          <p className="handover" aria-hidden="true">
            <Icon name="arrowRight" size={40} strokeWidth={2.4} />
            <span className="handover__name">{to}</span>
          </p>
          {turn.others.length > 0 ? (
            <section className="handover__others">
              <h2 className="heading">Also up on this phone</h2>
              <ul className="people">
                {turn.others.map((id) => (
                  <li key={id} className="people__row">
                    <span className="people__name">{name(id)}</span>
                    <button type="button" className="btn btn--secondary btn--small" onClick={() => confirm(id)}>
                      I’m {name(id)}
                    </button>
                  </li>
                ))}
              </ul>
            </section>
          ) : null}
          {turn.asked ? (
            <button type="button" className="btn btn--secondary btn--wide" onClick={hide}>
              Never mind
            </button>
          ) : null}
        </Phase>
      </Takeover>
    );
  }

  if (turn.kind === 'play') {
    const banner = (
      <aside className="phone-note phone-note--own">
        <p className="phone-note__line">
          <Icon name="eye" size={18} />
          <span>
            <strong>{possessive(name(turn.player))} screen.</strong> For {name(turn.player)} only.
          </span>
        </p>
        <button type="button" className="btn btn--secondary btn--small" onClick={hide}>
          Hide
        </button>
      </aside>
    );
    return <GameScreen {...props} banner={banner} />;
  }

  if (turn.kind === 'shared') {
    const round = view.play?.round;
    const judge = view.play !== null && view.play.mode !== 'h2h' ? view.play.round.judgePlayer : null;
    const banner =
      round?.phase === 'scored' ? (
        <aside className="phone-note">
          <p className="phone-note__line">
            <Icon name="users" size={18} />
            <span>The scores are for everyone. Whoever has the phone can move on when the table is ready.</span>
          </p>
        </aside>
      ) : (
        <aside className="phone-note">
          <p className="phone-note__line">
            <Icon name="users" size={18} />
            <span>
              This guess is the whole table’s, so anyone holding the phone can move a card.
              {judge !== null && mine.includes(judge) ? ` Not ${name(judge)}: the Judge stays out of it.` : ''}
            </span>
          </p>
          <OwnScreens view={view} mine={mine} onAsk={ask} />
        </aside>
      );
    return <GameScreen {...props} view={sharedView(view)} banner={banner} />;
  }

  const waiting = waitingOnOthers(view, held).map(name);
  const banner = (
    <aside className="phone-note">
      <p className="phone-note__line">
        <Icon name="clock" size={18} />
        <span>
          Nobody on this phone is up.
          {waiting.length > 0 ? ` Waiting on ${listNames(waiting)}.` : ''}
        </span>
      </p>
      <OwnScreens view={view} mine={mine} onAsk={ask} />
    </aside>
  );
  return <GameScreen {...props} view={tableView(view)} banner={banner} />;
}
