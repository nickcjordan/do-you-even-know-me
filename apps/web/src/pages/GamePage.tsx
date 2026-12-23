// /game/:code. The code is the game and the link is the invite: no accounts.

import { useEffect, useRef, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { SiteBar, TopStack } from '../components/Chrome';
import { PhoneScreen } from '../game/PhoneScreen';
import { Phase, Waiting } from '../game/parts';
import { newGame } from '../net/newGame';
import { isCode } from '../net/playerStore';
import { loadSiteKey, PASSWORD_REQUIRED, saveSiteKey, takeKeyFromLink } from '../net/siteKey';
import { useGameSocket } from '../net/useGameSocket';
import { useWakeLock } from '../net/useWakeLock';
import { NoGame } from './NoGame';
import { PasswordScreen, type Refused } from './PasswordScreen';
import { useTitle } from './useTitle';

export function GamePage() {
  const params = useParams();
  const code = (params.code ?? '').toUpperCase();
  useTitle(`Game ${code}`);
  if (!isCode(code)) return <BadCode />;
  // The key gives each code its own connection and its own state.
  return <Doorway key={code} code={code} />;
}

/**
 * When the site has a password, a device needs it before it can connect. One that came by an
 * invite link, or has been here before, already has it and goes straight through.
 */
function Doorway({ code }: { code: string }) {
  const [siteKey, setSiteKey] = useState(() => loadSiteKey());
  const [refused, setRefused] = useState<Refused | null>(null);
  const typed = useRef(false);

  // An invite link opened while this game is already on screen only changes the part after
  // the #, so the page doesn't load again. Its password is picked up here.
  useEffect(() => {
    function onHashChange() {
      if (!takeKeyFromLink()) return;
      typed.current = false;
      setRefused(null);
      setSiteKey(loadSiteKey());
    }
    window.addEventListener('hashchange', onHashChange);
    return () => window.removeEventListener('hashchange', onHashChange);
  }, []);

  if (PASSWORD_REQUIRED && (siteKey === undefined || refused)) {
    return (
      <PasswordScreen
        code={code}
        refused={refused}
        onSubmit={(key) => {
          typed.current = true;
          setRefused(null);
          setSiteKey(key);
        }}
      />
    );
  }

  return (
    <ConnectedGame
      // A new password is a new connection.
      key={siteKey ?? ''}
      code={code}
      siteKey={siteKey}
      // Kept only once it has worked, so a mistyped password is never remembered.
      onOpen={() => {
        if (siteKey) saveSiteKey(siteKey);
      }}
      onLocked={() => setRefused(typed.current ? 'typed' : 'remembered')}
    />
  );
}

interface ConnectedGameProps {
  code: string;
  siteKey: string | undefined;
  onOpen: () => void;
  onLocked: () => void;
}

function ConnectedGame({ code, siteKey, onOpen, onLocked }: ConnectedGameProps) {
  const { view, conn, notice, dismissNotice, act, join, claim, noGame, addHeld } = useGameSocket(code, siteKey);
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
      actions={{ act, join, claim, addHeld }}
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
