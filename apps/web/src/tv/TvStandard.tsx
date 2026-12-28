// The TV page for Standard and Team Play: one stage per phase, and the scoreboard beside it.
// It is the spectator's view, so it never shows a hand, a pick, or the Judge's order before
// the Judge shows it.

import { actingNow } from '@dykm/engine';
import type { GameView, StandardPlayView } from '@dykm/engine';
import type { ReactNode } from 'react';
import { cardInfo } from '../cards';
import { LensCard } from '../components/Card';
import { Icon, Mark } from '../components/Icon';
import { Presence } from '../components/Presence';
import { Token, flipName } from '../components/Token';
import { GuessTimer } from '../game/GuessTimer';
import { listNames, ordinal, playerName, possessive, seatName } from '../game/helpers';
import { Prompt } from '../game/parts';
import { isAway } from '../game/presence';
import { StandardHighlights } from '../game/Recap';
import { RULE } from '../game/rulesText';
import type { Clock } from '../game/useCountdown';
import { TvAway, TvRow, TvScoreRow, TvSide, TvStage, TvTag } from './TvParts';
import type { RoundFacts, TvSlot } from './TvParts';
import { revealSlots, roundGain, roundLabel, scoredCards, standardWinnerTitle, standings } from './tvModel';
import type { TableMark } from './tvModel';

interface Props {
  view: GameView;
  play: StandardPlayView;
}

interface StageProps extends Props {
  /** The time on the server's clock, for the table's timer. */
  now: Clock;
}

/** The round's facts for the bar across the top. */
export function standardFacts(view: GameView, play: StandardPlayView): RoundFacts {
  const round = play.round;
  const judgeTeam = play.mode === 'team' ? play.seats[round.judgeSeat]?.name : undefined;
  return {
    round: roundLabel(play),
    people: (
      <>
        Judge: <strong>{playerName(view, round.judgePlayer)}</strong>
        {judgeTeam ? ` (${judgeTeam})` : null}
      </>
    ),
    flip: round.flip,
    lens: round.lens,
    usesLens: !view.lobby.options.casual,
  };
}

// ---------------------------------------------------------------------------
// The stage
// ---------------------------------------------------------------------------

export function StandardStage({ view, play, now }: StageProps) {
  if (view.status === 'finished') return <EndStage view={view} play={play} />;
  switch (play.round.phase) {
    case 'flip':
      return <FlipStage view={view} play={play} />;
    case 'lens':
      return <LensStage view={view} play={play} />;
    case 'pick':
      return <PickStage view={view} play={play} />;
    case 'lock':
      return <LockStage view={view} play={play} />;
    case 'guess':
      return <GuessStage view={view} play={play} now={now} />;
    case 'reveal':
      return <RevealStage view={view} play={play} />;
    case 'scored':
      return <ScoredStage view={view} play={play} />;
  }
}

/** One side of the heart token, drawn big, with its name. */
function Heart({ flip }: { flip: 'love' | 'loathe' }) {
  return (
    <figure className="tv-hearts__side">
      <Token kind={flip} size={96} />
      <figcaption>{flipName(flip)}</figcaption>
    </figure>
  );
}

function FlipStage({ view, play }: Props) {
  const round = play.round;
  const judge = playerName(view, round.judgePlayer);
  const tied = round.playingSeats.map((seat) => seatName(play, seat));
  return (
    <TvStage
      title={`${judge} is the Judge`}
      lead={
        round.tiebreak ? (
          <>
            <strong>{listNames(tied)}</strong> are tied for the most points.
          </>
        ) : undefined
      }
      centered
    >
      <div className="tv-hearts" role="img" aria-label="The heart token: Love It on one side, Loathe It on the other">
        <Heart flip="love" />
        <span className="tv-hearts__or" aria-hidden="true">
          or
        </span>
        <Heart flip="loathe" />
      </div>
    </TvStage>
  );
}

function LensStage({ play }: Props) {
  const flip = play.round.flip ?? 'love';
  return (
    <TvStage title={`It’s a ${flipName(flip)} round`} centered>
      <div className="tv-hearts">
        <Heart flip={flip} />
      </div>
    </TvStage>
  );
}

function PickStage({ view, play }: Props) {
  const round = play.round;
  const judge = playerName(view, round.judgePlayer);
  const team = play.mode === 'team';
  return (
    <TvStage
      title={round.tiebreak ? 'Tiebreak round' : 'Everyone is picking'}
      lead={<Prompt judge={judge} flip={round.flip ?? 'love'} lens={round.lens} />}
    >
      <div className="tv-pick">
        {round.lens !== null ? (
          <div className="tv-pick__lens">
            <LensCard id={round.lens} />
          </div>
        ) : null}
        <ul className="tv-pick__list" aria-label="Who’s picked">
          {round.playingSeats.map((seat) => {
            const done = round.pickedSeats.includes(seat);
            const away = view.players.filter((player) => play.seats[seat]?.members.includes(player.id) && isAway(player));
            return (
              <li key={seat} className={`tv-pick__row${done ? ' tv-pick__row--done' : ''}`}>
                <span className="tv-pick__name">{seatName(play, seat)}</span>
                {away.map((player) => (
                  <Presence key={player.id} away name={team ? player.name : undefined} />
                ))}
                {round.mulligans.includes(seat) ? (
                  <span className="tag tag--soft">
                    <Token kind="mul" size={20} />
                    Mulligan
                  </span>
                ) : null}
                <span className="tag tv-pick__state">
                  <Mark kind={done ? 'yes' : 'wait'} />
                  {done ? 'Picked' : 'Picking'}
                </span>
              </li>
            );
          })}
        </ul>
      </div>
    </TvStage>
  );
}

function LockStage({ view, play }: Props) {
  const round = play.round;
  const judge = playerName(view, round.judgePlayer);
  return (
    <TvStage title="The cards are face up" lead={<Prompt judge={judge} flip={round.flip ?? 'love'} lens={round.lens} />}>
      <TvRow label="The cards in play" slots={(round.row ?? []).map((card) => ({ card }))} />
    </TvStage>
  );
}

function GuessStage({ view, play, now }: StageProps) {
  const round = play.round;
  const move = round.guessMove;
  const guess = round.guess ?? round.row ?? [];
  return (
    <TvStage
      title="The table is guessing"
      // The table's timer, big, for the whole room. Nothing in a game with no timer. It sits
      // beside the title only, so the line that names the moved card keeps the whole width.
      aside={round.guessEndsAt != null ? <GuessTimer view={view} now={now} brief /> : undefined}
      wideLead
      lead={
        // One line whether or not anyone has moved yet, so the row under it never jumps.
        <p className="tv-move" aria-live="polite">
          {move ? (
            <>
              <strong>{playerName(view, move.by)}</strong> moved <strong>{cardInfo(move.card).text}</strong>.
            </>
          ) : (
            'Everyone sees this same order, and anyone can move a card.'
          )}
        </p>
      }
    >
      <TvRow
        label="The table’s guess so far"
        flip={round.flip ?? 'love'}
        // The card that was just moved is ringed, so the room can find it.
        slots={guess.map((card) => ({ card, strong: move?.card === card }))}
      />
    </TvStage>
  );
}

/** Under a card of the Judge's order: did the table have it in this spot? Worded as on the phones. */
function tableTag(mark: TableMark | null, bonus: number): ReactNode {
  if (mark === null) return null;
  if (mark.right) {
    return (
      <span className="tag">
        <Mark kind="yes" size={18} />
        The table had it right: +{bonus}
      </span>
    );
  }
  return (
    <span className="tag tag--soft">
      <Mark kind="no" size={18} />
      {mark.guessedPlace !== null ? `The table had it ${ordinal(mark.guessedPlace)}` : 'Not where the table had it'}
    </span>
  );
}

function RevealStage({ view, play }: Props) {
  const round = play.round;
  const places = revealSlots(round);
  const shown = places.filter((place) => place.card !== null).length;
  const slots: TvSlot[] = places.map((place) => ({
    card: place.card,
    pending: place.tableGuess,
    meta:
      place.card !== null ? (
        tableTag(place.mark, view.rules.tableBonus)
      ) : place.tableGuess !== null ? (
        <span className="tag tag--soft">The table’s guess</span>
      ) : null,
  }));
  return (
    <TvStage
      title={
        <>
          The Reveal{' '}
          <span className="tv-title__note">
            {shown} of {places.length} shown
          </span>
        </>
      }
      // One line, so the cards keep their height. Whose order it is, is in the bar at the top
      // and in the line at the bottom.
      lead={round.guess ? 'A dashed card is the table’s guess for that place.' : undefined}
    >
      <TvRow label="The Judge’s real order" flip={round.flip ?? 'love'} slots={slots} />
    </TvStage>
  );
}

/**
 * The scored row: who played each card, and how it did. The same facts as on the phones, in
 * fewer words, so they stay on one line under a card and every card keeps the same height.
 */
function scoredSlots(view: GameView, play: StandardPlayView): TvSlot[] {
  return scoredCards(play.round).map((entry) => ({
    card: entry.card,
    strong: entry.top,
    meta: (
      <span className="tags">
        {entry.owner !== null ? (
          <span className="tag">
            <Icon name="star" size={16} />
            {possessive(seatName(play, entry.owner))} card
          </span>
        ) : null}
        {entry.top ? (
          <span className="tag">
            <Mark kind="yes" size={18} />
            Highest card: wins the tiebreak
          </span>
        ) : null}
        {entry.tableRight ? (
          <span className="tag">
            <Mark kind="yes" size={18} />
            Table right: +{view.rules.tableBonus}
          </span>
        ) : null}
        {entry.doubled ? (
          <span className="tag">
            <Token kind="dd" size={20} />
            Doubled
          </span>
        ) : null}
      </span>
    ),
  }));
}

function ScoredStage({ view, play }: Props) {
  const round = play.round;
  return (
    <TvStage
      title={round.tiebreak ? 'The tiebreak is settled' : `Round ${round.index + 1} scores`}
      lead={round.tiebreak ? 'The highest card wins. Tiebreak places add no points.' : undefined}
    >
      <TvRow
        label="The Judge’s order, with who played each card"
        flip={round.flip ?? 'love'}
        slots={scoredSlots(view, play)}
      />
    </TvStage>
  );
}

function EndStage({ view, play }: Props) {
  const winners = play.winners ?? [];
  return (
    <TvStage
      title={standardWinnerTitle(play)}
      lead={play.round.tiebreak && winners.length === 1 ? 'Settled by the tiebreak round.' : undefined}
    >
      <div className="tv-end">
        <StandardHighlights view={view} play={play} />
      </div>
    </TvStage>
  );
}

// ---------------------------------------------------------------------------
// The scoreboard
// ---------------------------------------------------------------------------

export function StandardSide({ view, play }: Props) {
  const finished = view.status === 'finished';
  const round = play.round;
  const team = play.mode === 'team';
  const acting = actingNow(view);
  // Seats keep their places during a game, so a name is always where it was. At the end they
  // are ranked.
  const rows = finished
    ? standings(play)
    : play.seats.map((seat, index) => ({ index, name: seat.name, score: seat.score, won: false }));

  return (
    <TvSide title={finished ? 'Final scores' : 'Scores'}>
      <ol className="tv-scores">
        {rows.map((row) => {
          const members = play.seats[row.index]?.members ?? [];
          const judging = !finished && row.index === round.judgeSeat;
          // A team's members, each one here or away, and which of them is judging.
          const under: ReactNode = team
            ? members.map((id) => {
                const player = view.players.find((p) => p.id === id);
                const name = player?.name ?? 'Someone';
                return (
                  <Presence
                    key={id}
                    away={player ? isAway(player) : true}
                    bot={player?.bot}
                    name={judging && id === round.judgePlayer ? `${name}, judging` : name}
                  />
                );
              })
            : undefined;
          return (
            <TvScoreRow
              key={row.index}
              name={row.name}
              score={row.score}
              won={row.won}
              up={members.some((id) => acting.includes(id))}
              gain={finished ? null : roundGain(round, row.index)}
              under={under}
              tags={
                <>
                  {judging ? <TvTag icon="eye">Judge</TvTag> : null}
                  {row.won ? <TvTag icon="star">Winner</TvTag> : null}
                  {!finished && round.doubleDowns.includes(row.index) ? (
                    <span className="tag">
                      <Token kind="dd" size={20} />
                      Double Down
                    </span>
                  ) : null}
                  {team ? null : members.map((id) => <TvAway key={id} view={view} id={id} />)}
                </>
              }
            />
          );
        })}
      </ol>
    </TvSide>
  );
}
