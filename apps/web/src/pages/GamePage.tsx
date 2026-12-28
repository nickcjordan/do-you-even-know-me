// /game/:code. The code is the game and the link is the invite: no accounts.

import { useEffect, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { SiteBar, TopStack } from '../components/Chrome';
import { PhoneScreen } from '../game/PhoneScreen';
import { Phase, Waiting } from '../game/parts';
import { newGame } from '../net/newGame';
import { isCode } from '../net/playerStore';
import { useGameSocket } from '../net/useGameSocket';
import { useWakeLock } from '../net/useWakeLock';
import { Doorway } from './Doorway';
import { NoGame } from './NoGame';
import { useTitle } from './useTitle';

export function GamePage() {
  const params = useParams();
  const code = (params.code ?? '').toUpperCase();
  useTitle(`Game ${code}`);
  if (!isCode(code)) return <BadCode />;
  // The key gives each code its own connection and its own state. The password gate is in
  // Doorway.tsx, shared with the TV page.
  return (
    <Doorway key={code} code={code}>
      {(door) => <ConnectedGame code={code} {...door} />}
    </Doorway>
  );
}

interface ConnectedGameProps {
  code: string;
  siteKey: string | undefined;
  onOpen: () => void;
  onLocked: () => void;
}

function ConnectedGame({ code, siteKey, onOpen, onLocked }: ConnectedGameProps) {
  const { view, conn, notice, dismissNotice, act, join, claim, noGame, addHeld, report, serverNow, timeUp } =
    useGameSocket(code, siteKey);
  // A round is mostly talking, so the screen is held on from the first round to the last.
  useWakeLock(view?.status === 'playing');
  const navigate = useNavigate();
  const [stuck, setStuck] = useState(false);

  // "New game" picked a code that already has a game: quietly ask for another one. The new
  // address replaces this one, so Back never lands on somebody else's game.
  useEffect(() => {
    if (noGame !== 'taken') return;
    const next = newGame.another(code);
    if (next) navigate(`/game/${next}`, { replace: true });
    else setStuck(true);
  }, [noGame, code, navigate]);

  // The callbacks are left out of the list on purpose: they only need to hear about a change.
  useEffect(() => {
    if (conn === 'open') onOpen();
    if (conn === 'locked') onLocked();
  }, [conn]);

  if (!view && stuck) return <NoGame code={code} stuck />;
  if (!view && noGame === 'none') return <NoGame code={code} />;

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
    // GameScreen, with the pass-the-phone flow around it when this phone seats several players.
    <PhoneScreen
      view={view}
      actions={{ act, join, claim, addHeld, report, timeUp }}
      conn={conn}
      now={serverNow}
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
