// A scored round, shown again: on the round's own score screen, in the Scores panel for the
// rounds already gone by, and on the results screen at the end. Plus the end-of-game
// highlights. Everything here is drawn from the view; see roundHistory.ts for what gets picked out.

import type {
  CardId,
  GameView,
  H2HPlayView,
  H2HRoundView,
  PlayerId,
  SeatIndex,
  SeatScore,
  StandardPlayView,
  StandardRoundView,
} from '@dykm/engine';
import type { ReactNode } from 'react';
import { cardInfo } from '../cards';
import { Box } from '../components/Box';
import { Icon, Mark } from '../components/Icon';
import { PlaceList } from '../components/RankList';
import type { PlaceSlot } from '../components/RankList';
import { FlipBadge, Token } from '../components/Token';
import { listNames, ordinal, playerName, plural, possessive, seatName } from './helpers';
import { LensLine } from './parts';
import { doubleDownCounts, doubleDownMark } from './houseRuleNumbers';
import { scoredRounds, standardHighlights } from './roundHistory';
import { RULE } from './rulesText';

// ---------------------------------------------------------------------------
// Standard and Team Play: one scored round
// ---------------------------------------------------------------------------

/**
 * One seat's points in a round in plain words: "Place 5 (doubled), place 2, and +1 for the table’s guess".
 * `multiplier` is what a Double Down counts for in this game.
 */
export function pointsInWords(score: SeatScore, bonus: number, multiplier: number): string {
  const cards = [...score.cards].sort((a, b) => b.place - a.place);
  const parts = cards.map((c) => `place ${c.place}${score.doubledCard === c.card ? ` (${doubleDownMark(multiplier)})` : ''}`);
  const right = cards.filter((c) => c.tableRight).length;
  if (right > 0) parts.push(`+${right * bonus} for the table’s guess`);
  const text = listNames(parts);
  return text.charAt(0).toUpperCase() + text.slice(1);
}

/** The Judge's order for a scored round, each card tagged with who played it and how it scored. */
export function standardSlots(view: GameView, play: StandardPlayView, round: StandardRoundView): PlaceSlot[] {
  const order = round.judgeOrder ?? (round.revealedOrder ?? []).filter((card): card is CardId => card !== null);
  const scores = round.scores ?? [];
  const team = play.mode === 'team';
  return order.map((card, index) => {
    const owner = round.owners[card];
    const ownerScore = owner === undefined ? undefined : scores.find((s) => s.seat === owner);
    const entry = ownerScore?.cards.find((c) => c.card === card);
    const top = round.tiebreak && index === order.length - 1;
    return {
      card,
      strong: top,
      meta: (
        <span className="tags">
          {owner !== undefined ? (
            <span className="tag">
              <Icon name="star" size={16} />
              {owner === play.you.seat ? (team ? 'Your team’s card' : 'Your card') : `${possessive(seatName(play, owner))} card`}
            </span>
          ) : null}
          {top ? (
            <span className="tag">
              <Mark kind="yes" size={18} />
              Highest card: wins the tiebreak
            </span>
          ) : null}
          {entry?.tableRight ? (
            <span className="tag">
              <Mark kind="yes" size={18} />
              The table had it right: +{view.rules.tableBonus}
            </span>
          ) : null}
          {ownerScore?.doubledCard === card ? (
            <span className="tag">
              <Token kind="dd" size={20} />
              Double Down: {doubleDownCounts(view.rules.doubleDownMultiplier)}
            </span>
          ) : null}
        </span>
      ),
    };
  });
}

interface RoundPointsProps {
  view: GameView;
  play: StandardPlayView;
  round: StandardRoundView;
  /** Show each seat's running total beside its points. Only right for the latest round. */
  totals?: boolean;
}

/** Who got what in a round, and why, seat by seat. */
export function RoundPoints({ view, play, round, totals = false }: RoundPointsProps) {
  const team = play.mode === 'team';
  const youJudged = view.you?.id === round.judgePlayer;
  return (
    <ul className="round-points">
      {play.seats.map((seat, index) => {
        const score = (round.scores ?? []).find((s) => s.seat === index);
        const judged = index === round.judgeSeat;
        return (
          <li key={index} className={`round-points__row${totals ? '' : ' round-points__row--plain'}`}>
            <div className="round-points__who">
              <span className="strong">
                {seat.name}
                {index === play.you.seat ? <span className="people__marks"> ({team ? 'your team' : 'you'})</span> : null}
              </span>
              <span className="small">
                {judged
                  ? youJudged
                    ? RULE.judgeNoScore
                    : 'The Judge this round'
                  : score
                    ? pointsInWords(score, view.rules.tableBonus, view.rules.doubleDownMultiplier)
                    : 'Sat this round out'}
              </span>
            </div>
            <span className="round-points__gain">{score ? `+${score.points}` : ''}</span>
            {totals ? (
              <span className="round-points__total">
                <span className="label">Total</span>
                <span className="round-points__number">{seat.score}</span>
              </span>
            ) : null}
          </li>
        );
      })}
    </ul>
  );
}

// ---------------------------------------------------------------------------
// Rounds gone by, each one folded away until it's tapped
// ---------------------------------------------------------------------------

interface FoldProps {
  title: string;
  /** A few quiet words beside the title: who judged, who guessed. */
  about: ReactNode;
  /** The one number worth seeing without opening it, e.g. "You +7". */
  gain: string | null;
  children: ReactNode;
}

function Fold({ title, about, gain, children }: FoldProps) {
  return (
    <li>
      <details className="past__round">
        <summary className="past__summary">
          <span className="past__title">
            <span className="strong">{title}</span>
            <span className="small">{about}</span>
          </span>
          {gain ? <span className="past__gain">{gain}</span> : null}
          <Icon name="down" size={18} strokeWidth={2.4} className="past__chevron" />
        </summary>
        <div className="past__body">{children}</div>
      </details>
    </li>
  );
}

interface StandardPastRoundsProps {
  view: GameView;
  play: StandardPlayView;
  rounds: StandardRoundView[];
  /** The Scores panel lists the latest round first; the results screen tells the game in order. */
  newestFirst?: boolean;
}

export function StandardPastRounds({ view, play, rounds, newestFirst = false }: StandardPastRoundsProps) {
  const team = play.mode === 'team';
  const list = newestFirst ? [...rounds].reverse() : rounds;
  return (
    <ol className="past">
      {list.map((round) => {
        const judge = playerName(view, round.judgePlayer);
        const youJudged = view.you?.id === round.judgePlayer;
        const mine = play.you.seat === null ? undefined : (round.scores ?? []).find((s) => s.seat === play.you.seat);
        let gain: string | null = null;
        if (round.tiebreak) gain = null;
        else if (mine) gain = `${team ? 'Your team' : 'You'} +${mine.points}`;
        else if (youJudged) gain = 'You judged';
        else if (play.you.seat !== null && play.you.seat === round.judgeSeat) gain = 'Your team judged';
        const name = round.tiebreak ? 'Tiebreak round' : `Round ${round.index + 1}`;
        return (
          <Fold key={round.index} title={name} about={youJudged ? 'You judged' : `Judge: ${judge}`} gain={youJudged ? null : gain}>
            <div className="status__facts">
              {round.flip ? <FlipBadge flip={round.flip} size={22} /> : null}
              {round.lens !== null ? <LensLine lens={round.lens} /> : null}
            </div>
            {round.tiebreak ? (
              <p className="small">The highest card wins. Tiebreak places add no points.</p>
            ) : (
              <RoundPoints view={view} play={play} round={round} />
            )}
            <PlaceList
              label={`${youJudged ? 'Your' : possessive(judge)} order in ${name.toLowerCase()}`}
              flip={round.flip ?? 'love'}
              slots={standardSlots(view, play, round)}
            />
          </Fold>
        );
      })}
    </ol>
  );
}

// ---------------------------------------------------------------------------
// The end of a Standard or Team Play game: the moments worth pointing at
// ---------------------------------------------------------------------------

export function StandardHighlights({ view, play }: { view: GameView; play: StandardPlayView }) {
  const found = standardHighlights(scoredRounds(play), view.rules);
  const team = play.mode === 'team';
  const inRound = (round: StandardRoundView) => `round ${round.index + 1}`;
  const card = (id: CardId) => <strong>{cardInfo(id).text}</strong>;
  const seat = (index: SeatIndex) => (index === play.you.seat ? (team ? 'Your team' : 'You') : seatName(play, index));
  const isYou = (id: PlayerId) => id === view.you?.id;

  const items: { label: string; body: ReactNode }[] = [];
  if (found.bigRound) {
    const { round, score } = found.bigRound;
    items.push({
      label: 'Biggest round',
      body: (
        <>
          {seat(score.seat)} scored <strong>{score.points}</strong> in {inRound(round)}.{' '}
          <span className="small">{pointsInWords(score, view.rules.tableBonus, view.rules.doubleDownMultiplier)}.</span>
        </>
      ),
    });
  }
  if (found.bestRead) {
    const { round, right, of } = found.bestRead;
    items.push({
      label: 'The table’s best read',
      body: (
        <>
          <strong>
            {right} of {of}
          </strong>{' '}
          cards in the right spot in {inRound(round)}, with {isYou(round.judgePlayer) ? 'you' : playerName(view, round.judgePlayer)}{' '}
          judging.
        </>
      ),
    });
  }
  if (found.surprise) {
    const { round, card: id, guessed, actual, of } = found.surprise;
    const judge = isYou(round.judgePlayer) ? 'You' : playerName(view, round.judgePlayer);
    items.push({
      label: 'Biggest surprise',
      body: (
        <>
          The table put {card(id)} {ordinal(guessed)} of {of} in {inRound(round)}. {judge} had it {ordinal(actual)}.
        </>
      ),
    });
  }
  if (found.doubleDown) {
    const { round, seat: index, card: id, gained } = found.doubleDown;
    const whose = index === play.you.seat ? (team ? 'Your team’s' : 'Your') : possessive(seatName(play, index));
    items.push({
      label: 'Best Double Down',
      body: (
        <>
          {whose} Double Down on {card(id)} added <strong>{gained}</strong> in {inRound(round)}.
        </>
      ),
    });
  }
  if (found.bestKnown) {
    const { player, right, of } = found.bestKnown;
    items.push({
      label: 'Best known',
      body: (
        <>
          The table knew {isYou(player) ? 'you' : playerName(view, player)} best:{' '}
          <strong>
            {right} of {of}
          </strong>{' '}
          cards in the right spot.
        </>
      ),
    });
  }
  if (found.hardest) {
    const { player, right, of } = found.hardest;
    items.push({
      label: 'Hardest to read',
      body: (
        <>
          {isYou(player) ? 'You' : playerName(view, player)} kept the table guessing:{' '}
          <strong>
            {right} of {of}
          </strong>{' '}
          cards in the right spot.
        </>
      ),
    });
  }
  if (items.length === 0) return null;

  return (
    <Box tab="Highlights" icon="star">
      <ul className="highlights">
        {items.map((item) => (
          <li key={item.label} className="highlights__item">
            <span className="label">{item.label}</span>
            <p>{item.body}</p>
          </li>
        ))}
      </ul>
    </Box>
  );
}

// ---------------------------------------------------------------------------
// Head to Head
// ---------------------------------------------------------------------------

/** The Judge's real order, each card tagged with where the Guesser's last guess had it. */
export function h2hSlots(round: H2HRoundView, who: string): PlaceSlot[] {
  return (round.judgeOrder ?? []).map((card, index) => {
    const guessed = round.guess.indexOf(card);
    const right = guessed === index;
    return {
      card,
      meta: (
        <span className={`tag${right ? '' : ' tag--soft'}`}>
          <Mark kind={right ? 'yes' : 'no'} size={18} />
          {right ? `${who} had it right` : guessed >= 0 ? `${who} had it ${ordinal(guessed + 1)}` : 'Not in this spot'}
        </span>
      ),
    };
  });
}

interface H2HPastRoundsProps {
  view: GameView;
  play: H2HPlayView;
  rounds: H2HRoundView[];
  newestFirst?: boolean;
}

export function H2HPastRounds({ view, rounds, newestFirst = false }: H2HPastRoundsProps) {
  const cards = view.rules.h2h.cards;
  const list = newestFirst ? [...rounds].reverse() : rounds;
  return (
    <ol className="past">
      {list.map((round) => {
        const youGuessed = view.you?.id === round.guesser;
        const youJudged = view.you?.id === round.judge;
        const guesser = playerName(view, round.guesser);
        const judge = playerName(view, round.judge);
        const name = round.extra ? `Extra round ${round.index + 1}` : `Round ${round.index + 1}`;
        return (
          <Fold
            key={round.index}
            title={name}
            about={youGuessed ? 'You guessed' : `${guesser} guessed`}
            gain={`+${round.points ?? 0}`}
          >
            {round.lens !== null ? (
              <div className="status__facts">
                <LensLine lens={round.lens} />
              </div>
            ) : null}
            <p className="small">
              {round.perfect
                ? `All ${cards} right on the first guess: ${plural(cards, 'point')}, plus the bonus point.`
                : `First count: ${round.firstCount ?? 0} of ${cards}. Second count: ${round.secondCount ?? 0} of ${cards}.`}
            </p>
            <PlaceList
              label={`${youJudged ? 'Your' : possessive(judge)} real order in ${name.toLowerCase()}`}
              flip="love"
              slots={h2hSlots(round, youGuessed ? 'You' : guesser)}
            />
          </Fold>
        );
      })}
    </ol>
  );
}
