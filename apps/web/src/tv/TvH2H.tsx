// The TV page for Head to Head: one stage per phase, the scoreboard beside it, and the result
// at the end (the verdict for Together, the winner for Versus).

import { actingNow } from '@dykm/engine';
import type { GameView, H2HPlayView } from '@dykm/engine';
import { Token, flipName } from '../components/Token';
import { listNames, playerName, plural, possessive } from '../game/helpers';
import { Prompt } from '../game/parts';
import { h2hSlots } from '../game/Recap';
import { VerdictLadder } from '../game/Results';
import { RULE } from '../game/rulesText';
import { TvAway, TvCount, TvRow, TvScoreRow, TvSide, TvStage, TvTag } from './TvParts';
import type { RoundFacts } from './TvParts';
import { h2hWinnerTitle, roundLabel } from './tvModel';

interface Props {
  view: GameView;
  play: H2HPlayView;
}

/** The round's facts for the bar across the top. */
export function h2hFacts(view: GameView, play: H2HPlayView): RoundFacts {
  const round = play.round;
  return {
    round: roundLabel(play),
    people: (
      <>
        Judge: <strong>{playerName(view, round.judge)}</strong> · Guesser: <strong>{playerName(view, round.guesser)}</strong>
      </>
    ),
    // No heart token in Head to Head: every round is a Love It round.
    flip: 'love',
    lens: round.lens,
    usesLens: true,
  };
}

// ---------------------------------------------------------------------------
// The stage
// ---------------------------------------------------------------------------

export function H2HStage({ view, play }: Props) {
  if (view.status === 'finished') return <EndStage view={view} play={play} />;
  const round = play.round;
  const judge = playerName(view, round.judge);
  const guesser = playerName(view, round.guesser);
  const cards = view.rules.h2h.cards;
  const inRightSpot = `of ${cards} in the right spot`;

  switch (round.phase) {
    case 'lens':
      return (
        <TvStage title={`${judge} is the Judge`} lead={RULE.h2hLoveIt} centered>
          <div className="tv-hearts">
            <figure className="tv-hearts__side">
              <Token kind="love" size={96} />
              <figcaption>{flipName('love')}</figcaption>
            </figure>
          </div>
        </TvStage>
      );

    case 'lock':
      return (
        <TvStage title="The cards are face up" lead={<Prompt judge={judge} flip="love" lens={round.lens} />}>
          <TvRow label="The cards in play" slots={round.cards.map((card) => ({ card }))} />
        </TvStage>
      );

    case 'guess':
      return (
        <TvStage title={`${guesser} is guessing`} lead={<Prompt judge={judge} flip="love" lens={round.lens} />}>
          <TvRow label={`${possessive(guesser)} guess so far`} flip="love" slots={round.guess.map((card) => ({ card }))} />
        </TvStage>
      );

    case 'second':
      return (
        <TvStage
          title={`${guesser} gets a second guess`}
          lead={RULE.secondGuess}
          aside={round.firstCount !== null ? <TvCount number={String(round.firstCount)}>{inRightSpot}</TvCount> : undefined}
        >
          <TvRow label={`${possessive(guesser)} guess so far`} flip="love" slots={round.guess.map((card) => ({ card }))} />
        </TvStage>
      );

    case 'reveal':
      return (
        <TvStage
          title={round.perfect ? 'A perfect first guess' : 'The second count'}
          lead={
            round.perfect
              ? `All ${cards} right on the first guess, so there’s no second guess, and ${guesser} scores a bonus point.`
              : `${possessive(guesser)} guess, lowest first.`
          }
          aside={<TvCount number={String(round.perfect ? cards : (round.secondCount ?? 0))}>{inRightSpot}</TvCount>}
        >
          <TvRow label={`${possessive(guesser)} guess`} flip="love" slots={round.guess.map((card) => ({ card }))} />
        </TvStage>
      );

    case 'scored':
      return (
        <TvStage
          title={round.extra ? 'Extra round score' : `Round ${round.index + 1} score`}
          lead={
            round.perfect
              ? `All ${cards} right on the first guess: ${plural(cards, 'point')}, plus the bonus point.`
              : `${plural(round.secondCount ?? 0, 'card')} in the right spot on the second count.`
          }
          aside={
            <TvCount number={`+${round.points ?? 0}`}>
              {play.scoring === 'together' ? `for ${listNames(play.players.map((id) => playerName(view, id)))}` : `for ${guesser}`}
            </TvCount>
          }
        >
          <TvRow label={`${possessive(judge)} real order`} flip="love" slots={h2hSlots(round, guesser)} />
        </TvStage>
      );
  }
}

function EndStage({ view, play }: Props) {
  const result = play.result;
  const total = play.scores[0] + play.scores[1];

  if (result?.scoring === 'together' || (result === null && play.scoring === 'together')) {
    const together = result?.scoring === 'together' ? result : null;
    return (
      <TvStage
        title={together?.verdict ?? 'That’s the game'}
        lead={
          <>
            Combined score: <strong>{together?.total ?? total}</strong>
          </>
        }
      >
        <div className="tv-end">
          <VerdictLadder rules={view.rules} active={together?.bandIndex ?? -1} />
        </div>
      </TvStage>
    );
  }

  const winners = result?.scoring === 'versus' ? result.winners : [];
  return (
    <TvStage title={h2hWinnerTitle(view, play)} centered>
      <ol className="tv-versus" aria-label="Final scores">
        {play.players.map((id, index) => (
          <li key={id} className={`tv-versus__side${winners.includes(id) ? ' tv-versus__side--won' : ''}`}>
            <span className="tv-versus__score">{play.scores[index]}</span>
            <span className="tv-versus__name">{playerName(view, id)}</span>
            {winners.includes(id) ? <TvTag icon="star">Winner</TvTag> : null}
          </li>
        ))}
      </ol>
    </TvStage>
  );
}

// ---------------------------------------------------------------------------
// The scoreboard
// ---------------------------------------------------------------------------

export function H2HSide({ view, play }: Props) {
  const finished = view.status === 'finished';
  const round = play.round;
  const acting = actingNow(view);
  const winners = play.result?.scoring === 'versus' ? play.result.winners : [];
  return (
    <TvSide title={finished ? 'Final scores' : 'Scores'}>
      <ol className="tv-scores">
        {play.scoring === 'together' ? (
          <TvScoreRow name="Together" score={play.scores[0] + play.scores[1]} under="The combined score" />
        ) : null}
        {play.players.map((id, index) => (
          <TvScoreRow
            key={id}
            name={playerName(view, id)}
            score={play.scores[index]}
            won={winners.includes(id)}
            up={acting.includes(id)}
            gain={!finished && round.phase === 'scored' && id === round.guesser ? (round.points ?? 0) : null}
            tags={
              <>
                {!finished && id === round.judge ? <TvTag icon="eye">Judge</TvTag> : null}
                {!finished && id === round.guesser ? <TvTag icon="cards">Guesser</TvTag> : null}
                {winners.includes(id) ? <TvTag icon="star">Winner</TvTag> : null}
                <TvAway view={view} id={id} />
              </>
            }
          />
        ))}
      </ol>
    </TvSide>
  );
}
