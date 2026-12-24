// Everything at /game/CODE once there is a view, as a pure function of that view. The page
// gives it the real connection; the dev gallery gives it fixtures and actions that do nothing.

import type { GameView } from '@dykm/engine';
import { useEffect, useRef } from 'react';
import type { ReactNode } from 'react';
import { SiteBar, TopStack } from '../components/Chrome';
import type { ConnState, Notice } from '../net/useGameSocket';
import { H2HGame } from './H2HGame';
import type { GameActions } from './helpers';
import { ClaimPanel, JoinForm, Lobby } from './Lobby';
import { Phase, Waiting } from './parts';
import { H2HResults, StandardResults } from './Results';
import { StandardGame } from './StandardGame';
import { H2HStatus, StandardStatus } from './Status';
import { useMoveCue } from './useMoveCue';

interface GameScreenProps {
  view: GameView;
  actions: GameActions;
  conn?: ConnState;
  notice?: Notice | null;
  onDismissNotice?: () => void;
  /** Start with the scoreboard open. Only the gallery uses it. */
  scoresOpen?: boolean;
  /** A strip above the screen's own content. A shared phone says whose screen this is there. */
  banner?: ReactNode;
}

export function GameScreen({ view, actions, conn = 'open', notice = null, onDismissNotice, scoresOpen, banner }: GameScreenProps) {
  useMoveCue(view);
  // Changes with every new view and every refused move: see useSharedOrder.
  const syncKey = `${view.version}:${notice?.id ?? 0}`;
  const play = view.play;
  const mode = view.status === 'lobby' ? view.lobby.mode : (play?.mode ?? null);

  // A new step starts at the top of the page: what just changed (the count, the scores, whose
  // turn it is) is up there, and the last step may have left the page scrolled down a long row.
  // Showing the next card of the Reveal is the same step, so the page stays put for it.
  const stepKey = `${view.status}:${play?.round.index ?? ''}:${play?.round.phase ?? ''}`;
  const lastStep = useRef(stepKey);
  useEffect(() => {
    if (lastStep.current === stepKey) return;
    lastStep.current = stepKey;
    window.scrollTo({ top: 0 });
  }, [stepKey]);

  let status: ReactNode = null;
  let body: ReactNode;

  if (view.status === 'lobby') {
    body = view.you ? <Lobby view={view} actions={actions} /> : <JoinForm view={view} actions={actions} />;
  } else if (!play) {
    body = (
      <Phase title="One moment">
        <Waiting>Getting the game ready.</Waiting>
      </Phase>
    );
  } else if (view.status === 'finished') {
    body =
      play.mode === 'h2h' ? (
        <H2HResults view={view} play={play} actions={actions} />
      ) : (
        <StandardResults view={view} play={play} actions={actions} />
      );
  } else if (play.mode === 'h2h') {
    status = <H2HStatus view={view} play={play} defaultOpen={scoresOpen} report={actions.report} />;
    body = <H2HGame view={view} play={play} actions={actions} syncKey={syncKey} />;
  } else {
    status = <StandardStatus view={view} play={play} defaultOpen={scoresOpen} report={actions.report} />;
    body = <StandardGame view={view} play={play} actions={actions} syncKey={syncKey} />;
  }

  return (
    <div className="page page--game" data-mode={mode ?? 'neutral'}>
      <SiteBar code={view.code} />
      <TopStack conn={conn} notice={notice} onDismiss={onDismissNotice}>
        {status}
      </TopStack>
      {view.status !== 'lobby' && !view.you ? <ClaimPanel view={view} actions={actions} /> : null}
      {banner}
      {body}
    </div>
  );
}
