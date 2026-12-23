// The TV page before the game starts: the code and a big QR code to join by, and who's in.

import type { GameView } from '@dykm/engine';
import type { CSSProperties } from 'react';
import { MODE_STRIPS } from '../components/Box';
import { QrCode } from '../components/QrCode';
import { plural } from '../game/helpers';
import { inviteLink } from '../net/siteKey';
import { TvAway, TvScoreRow, TvSide, TvTag } from './TvParts';
import { lobbyShape } from './tvModel';

export function LobbyStage({ view }: { view: GameView }) {
  // The same link a phone's "Share link" sends: it carries the site's password when there is
  // one, so whoever scans it is let straight in.
  const invite = inviteLink(view.code);
  return (
    <main className="tv-stage tv-lobby">
      <div className="tv-lobby__words">
        <p className="label">Game code</p>
        <p className="tv-lobby__code" aria-label={`Game code ${view.code.split('').join(' ')}`}>
          {view.code}
        </p>
        <h1 className="tv-title">Join on your phone</h1>
        <p className="tv-lead">
          Point your phone’s camera at the square. Or go to <strong>{window.location.host}</strong> and enter the game code.
        </p>
      </div>
      <div className="tv-lobby__qr">
        <QrCode text={invite} label="A QR code of this game’s invite link" />
      </div>
    </main>
  );
}

export function LobbySide({ view }: { view: GameView }) {
  const count = view.players.length;
  const mode = MODE_STRIPS.find((strip) => strip.mode === view.lobby.mode);
  const teamOf = (id: string): number => view.lobby.teams.findIndex((team) => team.includes(id));
  const shape = lobbyShape(count);
  return (
    <TvSide title={count === 0 ? 'Nobody has joined yet' : `${plural(count, 'player')} joined`}>
      {mode ? (
        <p className="tv-side__note">
          <strong>{mode.name}</strong> · {mode.description}
        </p>
      ) : null}
      <ol className="tv-scores tv-scores--fit" data-columns={shape.columns} style={{ '--tv-list-rows': shape.rows } as CSSProperties}>
        {view.players.map((player) => {
          const team = view.lobby.mode === 'team' ? teamOf(player.id) : -1;
          return (
            <TvScoreRow
              key={player.id}
              name={player.name}
              tags={
                <>
                  {player.id === view.hostId ? <TvTag icon="star">Host</TvTag> : null}
                  {player.id === view.lobby.firstJudge ? <TvTag icon="eye">Judges first</TvTag> : null}
                  {team >= 0 ? <span className="tag tag--soft">Team {team + 1}</span> : null}
                  <TvAway view={view} id={player.id} />
                </>
              }
            />
          );
        })}
      </ol>
    </TvSide>
  );
}
