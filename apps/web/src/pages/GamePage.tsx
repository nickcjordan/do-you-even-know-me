// /game/:code. The code is the game and the link is the invite: no accounts.

import { Link, useParams } from 'react-router-dom';
import { SiteBar, TopStack } from '../components/Chrome';
import { GameScreen } from '../game/GameScreen';
import { Phase, Waiting } from '../game/parts';
import { isCode } from '../net/playerStore';
import { useGameSocket } from '../net/useGameSocket';
import { useTitle } from './useTitle';

export function GamePage() {
  const params = useParams();
  const code = (params.code ?? '').toUpperCase();
  useTitle(`Game ${code}`);
  if (!isCode(code)) return <BadCode />;
  // The key gives each code its own connection and its own state.
  return <ConnectedGame key={code} code={code} />;
}

function ConnectedGame({ code }: { code: string }) {
  const { view, conn, notice, dismissNotice, act, join, claim } = useGameSocket(code);

  if (!view) {
    return (
      <div className="page page--game" data-mode="neutral">
        <SiteBar code={code} />
        <TopStack notice={notice} onDismiss={dismissNotice} />
        <Phase title={conn === 'reconnecting' ? 'Still trying to connect' : 'Connecting'}>
          <Waiting>
            {conn === 'reconnecting'
              ? 'Can’t reach the game right now. This page keeps trying on its own.'
              : 'Finding your game.'}
          </Waiting>
        </Phase>
      </div>
    );
  }

  return (
    <GameScreen
      view={view}
      actions={{ act, join, claim }}
      conn={conn}
      notice={notice}
      onDismissNotice={dismissNotice}
    />
  );
}

function BadCode() {
  return (
    <div className="page page--game" data-mode="neutral">
      <SiteBar />
      <Phase title="That code doesn’t look right" lead="A game code is 4 letters and numbers, like the one in your invite link.">
        <Link to="/" className="btn btn--wide">
          Back to the start
        </Link>
      </Phase>
    </div>
  );
}
