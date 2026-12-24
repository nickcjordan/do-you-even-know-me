// The status box that stays at the top during play: the round, the Judge, Love It or
// Loathe It, the Lens, and the scoreboard behind a "Scores" button.

import { actingNow } from '@dykm/engine';
import type { Flip, GameView, H2HPlayView, LensId, StandardPlayView } from '@dykm/engine';
import { useId, useState } from 'react';
import type { ReactNode } from 'react';
import { Icon } from '../components/Icon';
import { Presence } from '../components/Presence';
import { FlipBadge, PowerToken, Token } from '../components/Token';
import { listNames, playerName, seatName } from './helpers';
import type { GameActions } from './helpers';
import { LensLine } from './parts';
import { isAway } from './presence';
import { H2HPastRounds, StandardPastRounds } from './Recap';
import { HouseRulesList } from './HouseRules';
import { ScoresExtras } from './ScoresExtras';

interface StatusBoxProps {
  /** "Round 3 of 8" */
  round: string;
  /** Who is who this round. */
  people: ReactNode;
  flip: Flip | null;
  lens: LensId | null;
  /** False when the game has no Lens cards (playing it casual). */
  usesLens: boolean;
  /** One more fact for the round, e.g. the Double Downs in play. */
  extra?: ReactNode;
  /** The few words on the Scores button, e.g. the viewer's own score. */
  scoreSummary?: string;
  scoreboard: ReactNode;
  /** Under the scoreboard, in the same panel: the settings and links that aren't scores. */
  extras?: ReactNode;
  /** Start with the scoreboard open (the gallery shows it both ways). */
  defaultOpen?: boolean;
}

function StatusBox({ round, people, flip, lens, usesLens, extra, scoreSummary, scoreboard, extras, defaultOpen = false }: StatusBoxProps) {
  const [open, setOpen] = useState(defaultOpen);
  const panelId = useId();
  return (
    <section className="box status" aria-label="This round">
      <div className="box__top">
        <h2 className="box__tab">
          <Icon name="round" size={14} strokeWidth={2.4} />
          <span>{round}</span>
        </h2>
        <button
          type="button"
          className="status__toggle"
          aria-expanded={open}
          aria-controls={panelId}
          onClick={() => setOpen(!open)}
        >
          <span>{scoreSummary ? `Scores · ${scoreSummary}` : 'Scores'}</span>
          <Icon name={open ? 'up' : 'down'} size={18} strokeWidth={2.4} />
        </button>
      </div>
      <div className="status__body">
        <p className="status__people">{people}</p>
        <div className="status__facts">
          {flip ? (
            <FlipBadge flip={flip} size={24} />
          ) : (
            <span className="status__pending">Heart token not flipped yet</span>
          )}
          {!usesLens ? null : lens !== null ? (
            <LensLine lens={lens} />
          ) : (
            <span className="status__pending">No Lens yet</span>
          )}
          {extra}
        </div>
      </div>
      {open ? (
        <div className="status__scores" id={panelId}>
          {scoreboard}
          {extras}
        </div>
      ) : null}
    </section>
  );
}

// ---------------------------------------------------------------------------
// Standard and Team Play
// ---------------------------------------------------------------------------

interface StandardStatusProps {
  view: GameView;
  play: StandardPlayView;
  defaultOpen?: boolean;
  /** For "Something broke?" in the Scores panel. */
  report?: GameActions['report'];
}

export function StandardStatus({ view, play, defaultOpen, report }: StandardStatusProps) {
  const round = play.round;
  const casual = view.lobby.options.casual;
  const judge = playerName(view, round.judgePlayer);
  const judgeTeam = play.mode === 'team' ? play.seats[round.judgeSeat]?.name : undefined;
  const mySeat = play.you.seat !== null ? play.seats[play.you.seat] : undefined;
  return (
    <StatusBox
      round={round.tiebreak ? 'Tiebreak round' : `Round ${round.index + 1} of ${play.totalRounds}`}
      people={
        <>
          Judge: <strong>{play.you.role === 'judge' ? 'You' : judge}</strong>
          {judgeTeam ? ` (${judgeTeam})` : null}
        </>
      }
      flip={round.flip}
      lens={round.lens}
      usesLens={!casual}
      extra={<DoubleDownsInPlay play={play} />}
      // Kept short: it shares one line with the round's tab on a phone.
      scoreSummary={mySeat ? `${play.mode === 'team' ? 'team' : 'you'} ${mySeat.score}` : undefined}
      scoreboard={<StandardScoreboard view={view} play={play} />}
      extras={<ScoresExtras code={view.code} playing={view.you !== null} report={report} />}
      defaultOpen={defaultOpen}
    />
  );
}

/**
 * The Double Downs on the table this round. They're public, like a token laid down, and they
 * sit in the status box so they stay on screen however far the page is scrolled.
 */
function DoubleDownsInPlay({ play }: { play: StandardPlayView }) {
  const seats = play.round.doubleDowns;
  if (seats.length === 0) return null;
  const names = seats.map((seat) => (seat === play.you.seat ? (play.mode === 'team' ? 'your team' : 'you') : seatName(play, seat)));
  return (
    <span className="in-play" role="status">
      <Token kind="dd" size={22} />
      <span>
        <strong>Double Down:</strong> {listNames(names)}
      </span>
    </span>
  );
}

/** Beside a name in the scoreboard: the game is waiting on this one. */
function MoveTag({ yours }: { yours: boolean }) {
  return (
    <span className="tag">
      <Icon name="clock" size={16} />
      {yours ? 'Your move' : 'Their move'}
    </span>
  );
}

export function StandardScoreboard({ view, play }: { view: GameView; play: StandardPlayView }) {
  const tokens = !view.lobby.options.casual;
  const acting = actingNow(view);
  // The round on screen shows its own points, so this lists the rounds before it. It's how
  // anyone gets back to a round's points after the Judge has tapped "Next round".
  const past = play.history;
  return (
    <div className="stack stack--tight">
    <ol className="scores">
      {play.seats.map((seat, index) => {
        const isJudge = view.status === 'playing' && index === play.round.judgeSeat;
        const isYou = index === play.you.seat;
        const up = seat.members.some((id) => acting.includes(id));
        return (
          <li key={index} className="scores__row">
            <div className="scores__who">
              <span className="scores__name">
                {seat.name}
                {isYou ? <span className="scores__mark"> ({play.mode === 'team' ? 'your team' : 'you'})</span> : null}
              </span>
              {isJudge ? (
                <span className="tag">
                  <Icon name="eye" size={16} />
                  Judge
                </span>
              ) : null}
              {up ? <MoveTag yours={view.you !== null && acting.includes(view.you.id) && seat.members.includes(view.you.id)} /> : null}
              <span className="scores__members">
                {seat.members.map((id) => {
                  const player = view.players.find((p) => p.id === id);
                  return (
                    <Presence
                      key={id}
                      away={player ? isAway(player) : true}
                      bot={player?.bot}
                      name={play.mode === 'team' ? (player?.name ?? 'Someone') : undefined}
                    />
                  );
                })}
              </span>
            </div>
            {tokens ? (
              <span className="scores__tokens">
                <PowerToken kind="dd" used={seat.doubleDownUsed} size={26} />
                <PowerToken kind="mul" used={seat.mulliganUsed} size={26} />
              </span>
            ) : null}
            <span className="scores__score">
              {seat.score}
              <span className="visually-hidden"> points</span>
            </span>
          </li>
        );
      })}
    </ol>
    <HouseRulesList view={view} />
    {past.length > 0 ? (
      <section className="past-rounds">
        <h3 className="label">Past rounds</h3>
        <StandardPastRounds view={view} play={play} rounds={past} newestFirst />
      </section>
    ) : null}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Head to Head
// ---------------------------------------------------------------------------

interface H2HStatusProps {
  view: GameView;
  play: H2HPlayView;
  defaultOpen?: boolean;
  /** For "Something broke?" in the Scores panel. */
  report?: GameActions['report'];
}

export function H2HStatus({ view, play, defaultOpen, report }: H2HStatusProps) {
  const round = play.round;
  const role = play.you.role;
  const judge = role === 'judge' ? 'You' : playerName(view, round.judge);
  const guesser = role === 'guesser' ? 'You' : playerName(view, round.guesser);
  const total = play.scores[0] + play.scores[1];
  return (
    <StatusBox
      round={round.extra ? 'Extra round' : `Round ${round.index + 1} of ${play.totalRounds}`}
      people={
        <>
          Judge: <strong>{judge}</strong> · Guesser: <strong>{guesser}</strong>
        </>
      }
      // No heart token in Head to Head: every round is a Love It round.
      flip="love"
      lens={round.lens}
      usesLens
      scoreSummary={play.scoring === 'together' ? `${total}` : `${play.scores[0]} to ${play.scores[1]}`}
      scoreboard={<H2HScoreboard view={view} play={play} />}
      extras={<ScoresExtras code={view.code} playing={view.you !== null} report={report} />}
      defaultOpen={defaultOpen}
    />
  );
}

export function H2HScoreboard({ view, play }: { view: GameView; play: H2HPlayView }) {
  const total = play.scores[0] + play.scores[1];
  const acting = actingNow(view);
  // The round on screen shows its own score, so this lists the rounds before it.
  const rounds = play.history;
  return (
    <div className="stack stack--tight">
      <ol className="scores">
        {play.scoring === 'together' ? (
          <li className="scores__row">
            <div className="scores__who">
              <span className="scores__name">Together</span>
              <span className="scores__members">Your combined score</span>
            </div>
            <span className="scores__score">{total}</span>
          </li>
        ) : null}
        {play.players.map((id, index) => {
          const player = view.players.find((p) => p.id === id);
          return (
            <li key={id} className="scores__row">
              <div className="scores__who">
                <span className="scores__name">
                  {player?.name ?? 'Someone'}
                  {view.you?.id === id ? <span className="scores__mark"> (you)</span> : null}
                </span>
                {acting.includes(id) ? <MoveTag yours={view.you?.id === id} /> : null}
                <span className="scores__members">
                  <Presence away={player ? isAway(player) : true} bot={player?.bot} />
                </span>
              </div>
              <span className="scores__score">
                {play.scores[index]}
                <span className="visually-hidden"> points</span>
              </span>
            </li>
          );
        })}
      </ol>
      <HouseRulesList view={view} />
      {rounds.length > 0 ? (
        <section className="past-rounds">
          <h3 className="label">Past rounds</h3>
          <H2HPastRounds view={view} play={play} rounds={rounds} newestFirst />
        </section>
      ) : null}
    </div>
  );
}
