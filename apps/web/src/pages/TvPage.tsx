// /game/:code/tv. The game on a big screen for the room: the row, the scores, and who the
// game is waiting on.
//
// It only watches. It never says which player this device is, even if the device has joined
// this game, so it can't take a seat, and opening it never makes a player look "here". The
// site's password is asked for exactly as on the game page.

import { useEffect } from 'react';
import { Link, useParams } from 'react-router-dom';
import { isCode } from '../net/playerStore';
import { useGameSocket } from '../net/useGameSocket';
import { useWakeLock } from '../net/useWakeLock';
import { TvConnecting, TvFrame, TvScreen } from '../tv/TvScreen';
import { TvStage, TvTop } from '../tv/TvParts';
import { Doorway } from './Doorway';
import type { Door } from './Doorway';
import { useTitle } from './useTitle';

export function TvPage() {
  const params = useParams();
  const code = (params.code ?? '').toUpperCase();
  useTitle(`TV · Game ${code}`);
  if (!isCode(code)) return <BadCode />;
  // The key gives each code its own connection and its own state.
  return (
    <Doorway key={code} code={code}>
      {(door) => <ConnectedTv code={code} {...door} />}
    </Doorway>
  );
}

function ConnectedTv({ code, siteKey, onOpen, onLocked }: { code: string } & Door) {
  // Watch only: see useGameSocket.
  const { view, conn, noGame, serverNow } = useGameSocket(code, siteKey, true);
  // A TV left alone would dim or sleep long before a game ends.
  useWakeLock(true);

  // The callbacks are left out of the list on purpose: they only need to hear about a change.
  useEffect(() => {
    if (conn === 'open') onOpen();
    if (conn === 'locked') onLocked();
  }, [conn]);

  // A link never makes a game, and neither does a TV: an unknown code says so (see NoGame.tsx).
  if (!view && noGame === 'none') return <NoGameOnTv code={code} />;
  if (!view) return <TvConnecting code={code} conn={conn} />;
  return <TvScreen view={view} conn={conn} now={serverNow} />;
}

function NoGameOnTv({ code }: { code: string }) {
  return (
    <TvFrame mode="neutral" wide>
      <TvTop conn="open" />
      <TvStage
        title="There’s no game with this code"
        lead={
          <>
            Nobody has started a game with the code <strong>{code}</strong>. Start the game on a phone first, then
            open this page from its Scores panel.
          </>
        }
        centered
      >
        <Link to="/" className="btn">
          Back to the start
        </Link>
      </TvStage>
    </TvFrame>
  );
}

function BadCode() {
  return (
    <TvFrame mode="neutral" wide>
      <TvTop conn="open" />
      <TvStage
        title="That code doesn’t look right"
        lead="A game code is 4 letters and numbers, like the one in your invite link."
        centered
      >
        <Link to="/" className="btn">
          Back to the start
        </Link>
      </TvStage>
    </TvFrame>
  );
}
