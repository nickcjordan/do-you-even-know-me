// Before the game: joining, the lobby, and claiming a seat once a game is under way.

import { NAME_MAX } from '@dykm/engine';
import type { GameView, Mode, PlayerId, Rules } from '@dykm/engine';
import { useId, useState } from 'react';
import type { FormEvent } from 'react';
import { Link } from 'react-router-dom';
import { Box, MODE_STRIPS, ModeStrip } from '../components/Box';
import { ActionBar } from '../components/Chrome';
import { ConfirmButton } from '../components/Confirm';
import { BotMark } from '../components/Presence';
import { Dot, Icon } from '../components/Icon';
import { QrCode } from '../components/QrCode';
import { inviteLink } from '../net/siteKey';
import { useWakeLock } from '../net/useWakeLock';
import type { GameActions } from './helpers';
import { hostName, isHost, listNames, playerName, plural } from './helpers';
import { HouseRules } from './HouseRules';
import { LobbyExtras } from './LobbyExtras';
import { Phase, Waiting } from './parts';
import { LargeTextToggle } from './ScoresExtras';
import { TvLink } from './TvLink';
import { RULE, togetherRule, versusRule } from './rulesText';

interface ScreenProps {
  view: GameView;
  actions: GameActions;
}

function Presence({ connected, bot }: { connected: boolean; bot?: boolean }) {
  // A bot has no phone to be here or away on. It says what it is.
  if (bot) return <BotMark />;
  return (
    <span className="presence">
      <Dot filled={connected} />
      {connected ? 'Here' : 'Away'}
    </span>
  );
}

// ---------------------------------------------------------------------------
// Not in yet
// ---------------------------------------------------------------------------

export function JoinForm({ view, actions }: ScreenProps) {
  const [name, setName] = useState('');
  const formId = useId();
  const inputId = useId();
  const ready = name.trim().length > 0;

  function submit(event: FormEvent) {
    event.preventDefault();
    if (ready) actions.join(name.trim());
  }

  // A game somebody asked for that nobody is in: the one "New game" just made, or a lobby
  // everyone has left. A code nobody made a game with never gets here (see pages/NoGame.tsx).
  const empty = view.players.length === 0;

  return (
    <Phase
      title={empty ? 'Nobody’s here yet' : `Join game ${view.code}`}
      lead={
        empty
          ? `If you join, you’ll be starting a new game with the code ${view.code}, and you’ll be the host.`
          : 'Add your name, and you’re in.'
      }
      actions={
        <ActionBar>
          <button type="submit" form={formId} className="btn btn--wide" disabled={!ready}>
            {empty ? 'Start a new game' : 'Join'}
          </button>
        </ActionBar>
      }
    >
      <form id={formId} className="field" onSubmit={submit}>
        <label className="field__label" htmlFor={inputId}>
          Your name
        </label>
        <input
          id={inputId}
          className="input"
          value={name}
          maxLength={NAME_MAX}
          autoComplete="given-name"
          autoCapitalize="words"
          enterKeyHint="go"
          onChange={(event) => setName(event.target.value)}
        />
      </form>
      {view.players.length > 0 ? (
        <Box tab="Already here" icon="users" tone="neutral">
          <ul className="people">
            {view.players.map((player) => (
              <li key={player.id} className="people__row">
                <span className="people__name">{player.name}</span>
                <Presence connected={player.connected} bot={player.bot} />
              </li>
            ))}
          </ul>
        </Box>
      ) : (
        <Box tab="Joining someone else’s game?" icon="users" tone="neutral">
          <p>Then they aren’t in {view.code}. Check the code with them, and enter it again.</p>
          <Link to="/" className="btn btn--wide btn--secondary">
            Enter a different code
          </Link>
        </Box>
      )}
    </Phase>
  );
}

/** Shown above the game to a device that isn't anyone yet, once the game has started. */
export function ClaimPanel({ view, actions }: ScreenProps) {
  return (
    <Box tab="Is one of these you?" icon="users" tone="neutral" className="claim">
      <p>
        This game has already started, so nobody new can join. If you’re one of these players on a new phone, tap
        your name.
      </p>
      <ul className="people">
        {view.players.filter((player) => !player.bot).map((player) => (
          <li key={player.id} className="people__row">
            <span className="people__name">{player.name}</span>
            <Presence connected={player.connected} />
            <ConfirmButton
              className="btn btn--secondary btn--small"
              title={`You’re ${player.name}?`}
              body={<p>This phone will play as {player.name} from here on.</p>}
              confirmLabel="That’s me"
              cancelLabel="Not me"
              onConfirm={() => actions.claim(player.id)}
            >
              That’s me
            </ConfirmButton>
          </li>
        ))}
      </ul>
    </Box>
  );
}

// ---------------------------------------------------------------------------
// The lobby
// ---------------------------------------------------------------------------

export function Lobby({ view, actions }: ScreenProps) {
  const host = isHost(view);
  const blocked = view.lobby.startBlockedBy;
  return (
    <Phase
      title="Get everyone in"
      lead="Share the code or the link. Everyone plays on their own phone, or a few can pass one around."
      actions={
        <ActionBar status={host ? (blocked ?? undefined) : `Waiting for ${hostName(view)} to start the game.`}>
          {host ? (
            <button
              type="button"
              className="btn btn--wide"
              disabled={blocked !== null}
              onClick={() => actions.act({ type: 'start' })}
            >
              Start the game
            </button>
          ) : null}
        </ActionBar>
      }
    >
      <CodeBox code={view.code} />
      <PlayersBox view={view} actions={actions} />
      <ModeBox view={view} />
      {host ? <HostSetup view={view} actions={actions} /> : <SetupSummary view={view} />}
      <HouseRules view={view} actions={actions} />
      <TvLink code={view.code} />
    </Phase>
  );
}

function CodeBox({ code }: { code: string }) {
  const [state, setState] = useState<'idle' | 'copied' | 'manual'>('idle');
  const [qr, setQr] = useState(false);
  const qrId = useId();
  // What people see is the plain link. What gets shared also carries the site's password,
  // when there is one, so whoever taps it is let straight in.
  const link = `${window.location.origin}/game/${code}`;
  const invite = inviteLink(code);
  const canShare = typeof navigator.share === 'function';

  async function share() {
    if (canShare) {
      try {
        await navigator.share({ title: 'Do You Even Know Me?', text: `Join my game: ${code}`, url: invite });
        return;
      } catch (error) {
        // Closing the share sheet isn't a failure. Anything else falls through to copying.
        if (error instanceof DOMException && error.name === 'AbortError') return;
      }
    }
    try {
      await navigator.clipboard.writeText(invite);
      setState('copied');
    } catch {
      setState('manual');
    }
  }

  return (
    <Box tab="Game code" icon="share" tone="neutral">
      <p className="code" aria-label={`Game code ${code.split('').join(' ')}`}>
        {code}
      </p>
      <div className="btn-row">
        <button type="button" className="btn btn--secondary" onClick={share}>
          <Icon name={canShare ? 'share' : 'copy'} size={20} />
          {canShare ? 'Share link' : 'Copy link'}
        </button>
        <button type="button" className="btn btn--secondary" aria-expanded={qr} aria-controls={qrId} onClick={() => setQr(!qr)}>
          <Icon name="qr" size={20} />
          QR code
        </button>
      </div>
      {qr ? <QrPanel id={qrId} invite={invite} /> : null}
      <p className="small center" aria-live="polite">
        {state === 'copied' ? 'Link copied.' : state === 'manual' ? `Copy this link: ${invite}` : link}
      </p>
    </Box>
  );
}

/**
 * The invite link as a QR code, for a room where pointing a camera at the host's phone beats
 * passing a link around. It carries what the shared link carries, the site's password included.
 */
function QrPanel({ id, invite }: { id: string; invite: string }) {
  // Held up for other people to scan, so the screen mustn't dim while it's showing.
  useWakeLock(true);
  return (
    <div className="qr-panel" id={id}>
      <QrCode text={invite} label="A QR code of this game’s invite link" />
      <p className="small center">Point a phone’s camera at this to join.</p>
    </div>
  );
}

function PlayersBox({ view, actions }: ScreenProps) {
  const host = isHost(view);
  const [renaming, setRenaming] = useState(false);
  const [name, setName] = useState('');
  const inputId = useId();

  function submit(event: FormEvent) {
    event.preventDefault();
    if (name.trim()) actions.act({ type: 'rename', name: name.trim() });
    setRenaming(false);
  }

  return (
    <Box tab={`Players · ${view.players.length}`} icon="users" tone="neutral">
      <ul className="people">
        {view.players.map((player) => {
          const you = player.id === view.you?.id;
          const marks = [you ? 'you' : '', player.id === view.hostId ? 'host' : ''].filter(Boolean).join(', ');
          return (
            <li key={player.id} className="people__row">
              <span className="people__name">
                {player.name}
                {marks ? <span className="people__marks"> ({marks})</span> : null}
              </span>
              <Presence connected={player.connected} bot={player.bot} />
              {host && !you ? (
                <ConfirmButton
                  className="btn btn--quiet btn--small"
                  title={`Remove ${player.name}?`}
                  body={<p>{player.bot ? 'You can add a bot again.' : 'They can join again with the link.'}</p>}
                  confirmLabel="Remove"
                  cancelLabel="Keep them"
                  onConfirm={() => actions.act({ type: 'kick', playerId: player.id })}
                >
                  Remove
                </ConfirmButton>
              ) : null}
            </li>
          );
        })}
      </ul>
      <LobbyExtras view={view} actions={actions} />
      {renaming ? (
        <form className="inline-form" onSubmit={submit}>
          <label className="visually-hidden" htmlFor={inputId}>
            Your name
          </label>
          <input
            id={inputId}
            className="input"
            value={name}
            maxLength={NAME_MAX}
            autoCapitalize="words"
            onChange={(event) => setName(event.target.value)}
          />
          <button type="submit" className="btn">
            Save
          </button>
        </form>
      ) : (
        <div className="quiet-row">
          <button
            type="button"
            className="btn btn--quiet btn--small"
            onClick={() => {
              setName(playerName(view, view.you?.id));
              setRenaming(true);
            }}
          >
            Change my name
          </button>
          <ConfirmButton
            className="btn btn--quiet btn--small"
            title="Leave this game?"
            body={<p>You can come back with the link while it’s still in the lobby.</p>}
            confirmLabel="Leave"
            cancelLabel="Stay"
            onConfirm={() => actions.act({ type: 'leave' })}
          >
            Leave
          </ConfirmButton>
        </div>
      )}
      {/* Here as well as in the Scores panel, which only exists once the game is on: someone
          who needs bigger words needs them before the first card. */}
      <LargeTextToggle />
    </Box>
  );
}

/** What this many players gives, in the game's own numbers. */
function modeMeaning(mode: Mode, count: number, rules: Rules): string {
  if (mode === 'h2h') {
    return `${plural(rules.h2h.rounds, 'round')} for two. One of you is the Judge, the other is the Guesser. Swap every round.`;
  }
  if (mode === 'team') {
    const t = rules.team;
    return `${t.teams} teams. Each round, every team but the Judge’s plays ${plural(t.cardsEach, 'card')}. Each team takes ${plural(t.turnsEach, 'turn')} as the Judge, so that’s ${plural(t.teams * t.turnsEach, 'round')}.`;
  }
  const s = rules.standard[count];
  if (!s) return '';
  return `Each round, everyone but the Judge plays ${plural(s.cardsEach, 'card')}. Everyone takes ${plural(s.turnsEach, 'turn')} as the Judge, so that’s ${plural(count * s.turnsEach, 'round')}.`;
}

function ModeBox({ view }: { view: GameView }) {
  const mode = view.lobby.mode;
  const count = view.players.length;
  if (mode === null) {
    return (
      <Box tab="How many are playing?" icon="cards" tone="neutral">
        <p>The mode follows the number of players.</p>
        <div className="stack stack--tight">
          {MODE_STRIPS.map((strip) => (
            <ModeStrip key={strip.mode} {...strip} />
          ))}
        </div>
      </Box>
    );
  }
  const strip = MODE_STRIPS.find((s) => s.mode === mode);
  return (
    <Box tab={`With ${plural(count, 'player')}`} icon="cards">
      {strip ? <ModeStrip {...strip} count={String(count)} /> : null}
      <p>{modeMeaning(mode, count, view.rules)}</p>
    </Box>
  );
}

// ---------------------------------------------------------------------------
// Host setup
// ---------------------------------------------------------------------------

function HostSetup({ view, actions }: ScreenProps) {
  const mode = view.lobby.mode;
  const options = view.lobby.options;
  const judgeGroup = useId();
  const scoringGroup = useId();
  return (
    <Box tab="Host setup" icon="list">
      <fieldset className="choice-group">
        <legend className="field__label">Who’s the first Judge?</legend>
        <p className="field__hint">{RULE.nextBirthday}.</p>
        {view.players.map((player) => (
          <label key={player.id} className="choice">
            <input
              type="radio"
              name={judgeGroup}
              checked={view.lobby.firstJudge === player.id}
              onChange={() => actions.act({ type: 'setFirstJudge', playerId: player.id })}
            />
            <span className="choice__text">
              <span className="strong">{player.name}</span>
            </span>
          </label>
        ))}
      </fieldset>

      {mode === 'h2h' ? (
        <fieldset className="choice-group">
          <legend className="field__label">Two ways to score: pick one</legend>
          <label className="choice">
            <input
              type="radio"
              name={scoringGroup}
              checked={options.h2hScoring === 'together'}
              onChange={() => actions.act({ type: 'setOptions', options: { h2hScoring: 'together' } })}
            />
            <span className="choice__text">
              <span className="strong">Together</span>
              <span className="small">{togetherRule(view.rules)}</span>
            </span>
          </label>
          <label className="choice">
            <input
              type="radio"
              name={scoringGroup}
              checked={options.h2hScoring === 'versus'}
              onChange={() => actions.act({ type: 'setOptions', options: { h2hScoring: 'versus' } })}
            />
            <span className="choice__text">
              <span className="strong">Versus</span>
              <span className="small">{versusRule(view.rules)}</span>
            </span>
          </label>
        </fieldset>
      ) : null}

      {mode === 'standard' || mode === 'team' ? (
        <label className="choice choice--switch">
          <input
            type="checkbox"
            role="switch"
            checked={options.casual}
            onChange={(event) => actions.act({ type: 'setOptions', options: { casual: event.target.checked } })}
          />
          <span className="choice__text">
            <span className="strong">Playing it casual?</span>
            <span className="small">{RULE.casual}</span>
          </span>
          <span className="choice__state" aria-hidden="true">
            {options.casual ? 'On' : 'Off'}
          </span>
        </label>
      ) : null}

      {mode === 'team' ? <TeamEditor view={view} actions={actions} /> : null}
    </Box>
  );
}

function TeamEditor({ view, actions }: ScreenProps) {
  const teams = view.lobby.teams;

  function move(playerId: PlayerId, to: number) {
    const next = teams.map((team, index) => {
      const without = team.filter((id) => id !== playerId);
      return index === to ? [...without, playerId] : without;
    });
    actions.act({ type: 'setTeams', teams: next });
  }

  return (
    <div className="teams">
      <div className="teams__head">
        <div>
          <p className="field__label">Teams</p>
          <p className="field__hint">{RULE.unevenTeams}</p>
        </div>
        <button type="button" className="btn btn--secondary btn--small" onClick={() => actions.act({ type: 'shuffleTeams' })}>
          Shuffle teams
        </button>
      </div>
      {teams.map((team, index) => (
        <section key={index} className="team">
          <h3 className="team__name">
            Team {index + 1} <span className="people__marks">· {plural(team.length, 'player')}</span>
          </h3>
          <ul className="people">
            {team.map((id) => (
              <li key={id} className="people__row">
                <span className="people__name">{playerName(view, id)}</span>
                <label className="team__move">
                  <span className="visually-hidden">Move {playerName(view, id)} to</span>
                  <select className="select" value={index} onChange={(event) => move(id, Number(event.target.value))}>
                    {teams.map((_, t) => (
                      <option key={t} value={t}>
                        Team {t + 1}
                      </option>
                    ))}
                  </select>
                </label>
              </li>
            ))}
            {team.length === 0 ? <li className="people__row small">Nobody yet</li> : null}
          </ul>
        </section>
      ))}
    </div>
  );
}

/** What the host has set, for everyone else. */
function SetupSummary({ view }: { view: GameView }) {
  const mode = view.lobby.mode;
  const options = view.lobby.options;
  const first = view.lobby.firstJudge;
  return (
    <Box tab="The setup" icon="list">
      <Waiting>{hostName(view)} is setting things up.</Waiting>
      <dl className="facts">
        <div className="facts__row">
          <dt>First Judge</dt>
          <dd>{first ? playerName(view, first) : 'Not picked yet'}</dd>
        </div>
        {mode === 'h2h' ? (
          <div className="facts__row">
            <dt>Scoring</dt>
            <dd>{options.h2hScoring === 'together' ? 'Together' : 'Versus'}</dd>
          </div>
        ) : null}
        {mode === 'standard' || mode === 'team' ? (
          <div className="facts__row">
            <dt>Playing it casual</dt>
            <dd>{options.casual ? 'Yes: no Lens cards or power tokens' : 'No'}</dd>
          </div>
        ) : null}
      </dl>
      {mode === 'team' ? (
        <div className="teams">
          {view.lobby.teams.map((team, index) => (
            <section key={index} className="team">
              <h3 className="team__name">Team {index + 1}</h3>
              <p>
                {team.length > 0
                  ? listNames(team.map((id) => (id === view.you?.id ? `${playerName(view, id)} (you)` : playerName(view, id))))
                  : 'Nobody yet'}
              </p>
            </section>
          ))}
        </div>
      ) : null}
    </Box>
  );
}
