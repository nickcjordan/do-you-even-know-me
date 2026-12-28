// The TV page once there is a view, as a pure function of that view: the game on one big
// screen for the room. It only ever shows; nothing on it can be tapped to play.
//
// The view it is given is the spectator's, so there is nothing secret to leave out: no hand,
// no picks, and no Judge's order until the Judge shows it.

import '../styles/presence.css';
import '../styles/tv.css';

import type { GameView } from '@dykm/engine';
import type { ReactNode } from 'react';
import type { Clock } from '../game/useCountdown';
import type { ConnState } from '../net/useGameSocket';
import { H2HSide, H2HStage, h2hFacts } from './TvH2H';
import { LobbySide, LobbyStage } from './TvLobby';
import { TvFoot, TvStage, TvTop } from './TvParts';
import type { RoundFacts } from './TvParts';
import { StandardSide, StandardStage, standardFacts } from './TvStandard';

interface TvScreenProps {
  view: GameView;
  conn?: ConnState;
  /** The time on the server's clock, for the table's timer. The gallery's stands still. */
  now?: Clock;
}

export function TvScreen({ view, conn = 'open', now = Date.now }: TvScreenProps) {
  const play = view.play;
  const mode = view.status === 'lobby' ? view.lobby.mode : (play?.mode ?? null);

  let facts: RoundFacts | undefined;
  let stage: ReactNode;
  let side: ReactNode = null;

  if (view.status === 'lobby') {
    stage = <LobbyStage view={view} />;
    side = <LobbySide view={view} />;
  } else if (!play) {
    stage = <TvStage title="One moment" lead="Getting the game ready." centered />;
  } else if (play.mode === 'h2h') {
    if (view.status === 'playing') facts = h2hFacts(view, play);
    stage = <H2HStage view={view} play={play} />;
    side = <H2HSide view={view} play={play} />;
  } else {
    if (view.status === 'playing') facts = standardFacts(view, play);
    stage = <StandardStage view={view} play={play} now={now} />;
    side = <StandardSide view={view} play={play} />;
  }

  return (
    <TvFrame mode={mode ?? 'neutral'} wide={side === null}>
      <TvTop code={view.code} conn={conn} facts={facts} />
      {stage}
      {side}
      <TvFoot view={view} />
    </TvFrame>
  );
}

interface TvFrameProps {
  mode: string;
  /** No scoreboard: the stage takes the whole width. */
  wide?: boolean;
  children: ReactNode;
}

/** The screen itself: everything inside is sized from the screen, so it fills a TV of any size. */
export function TvFrame({ mode, wide = false, children }: TvFrameProps) {
  return (
    <div className="tv" data-mode={mode}>
      <div className={`tv__frame${wide ? ' tv__frame--wide' : ''}`}>{children}</div>
    </div>
  );
}

interface TvConnectingProps {
  code: string;
  conn: ConnState;
}

/** Before the first view arrives. */
export function TvConnecting({ code, conn }: TvConnectingProps) {
  const trying = conn === 'reconnecting';
  return (
    <TvFrame mode="neutral" wide>
      {/* The stage says it is still trying, so the bar doesn't say it too. */}
      <TvTop code={code} conn="open" />
      <TvStage
        title={trying ? 'Still trying to connect' : 'Connecting'}
        lead={trying ? 'Can’t reach the game right now. This page keeps trying on its own.' : 'Finding your game.'}
        centered
      />
    </TvFrame>
  );
}
