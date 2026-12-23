// The end of a game: who won (or the Together verdict), the final scores, and "Play again"
// for the host.

import type { GameView, H2HPlayView, Rules, StandardPlayView } from '@dykm/engine';
import { Link } from 'react-router-dom';
import { Box } from '../components/Box';
import { ActionBar } from '../components/Chrome';
import { Icon } from '../components/Icon';
import type { GameActions } from './helpers';
import { hostName, isHost, listNames, playerName } from './helpers';
import { HouseRulesList } from './HouseRules';
import { Phase } from './parts';
import { H2HPastRounds, StandardHighlights, StandardPastRounds } from './Recap';
import { h2hScoredRounds, scoredRounds } from './roundHistory';

interface EndBarProps {
  view: GameView;
  actions: GameActions;
}

function EndBar({ view, actions }: EndBarProps) {
  const host = isHost(view);
  return (
    <ActionBar status={host ? undefined : view.you ? `${hostName(view)} can start another game with the same players.` : undefined}>
      {host ? (
        <button type="button" className="btn btn--wide" onClick={() => actions.act({ type: 'playAgain' })}>
          Play again
        </button>
      ) : null}
      <Link to="/" className="btn btn--wide btn--secondary">
        Back to the start
      </Link>
    </ActionBar>
  );
}

// ---------------------------------------------------------------------------
// Standard and Team Play
// ---------------------------------------------------------------------------

interface StandardResultsProps {
  view: GameView;
  play: StandardPlayView;
  actions: GameActions;
}

export function StandardResults({ view, play, actions }: StandardResultsProps) {
  const winners = play.winners ?? [];
  const team = play.mode === 'team';
  const youWon = play.you.seat !== null && winners.includes(play.you.seat);
  const names = winners.map((seat) => play.seats[seat]?.name ?? 'Someone');

  let title: string;
  if (winners.length === 0) title = 'That’s the game';
  else if (winners.length === 1) title = youWon ? (team ? 'Your team wins!' : 'You win!') : `${names[0]} wins!`;
  else if (winners.length === play.seats.length) title = 'Everyone shares the win';
  else title = `${listNames(names)} share the win`;

  // Highest total first. Ties keep their seat order.
  const standings = play.seats.map((seat, index) => ({ seat, index })).sort((a, b) => b.seat.score - a.seat.score);

  return (
    <Phase
      title={title}
      lead={play.round.tiebreak && winners.length === 1 ? 'Settled by the tiebreak round.' : undefined}
      actions={<EndBar view={view} actions={actions} />}
    >
      <Box tab="Final scores" icon="list">
        <ol className="scores scores--final">
          {standings.map(({ seat, index }) => {
            const won = winners.includes(index);
            return (
              <li key={index} className={`scores__row${won ? ' scores__row--won' : ''}`}>
                <div className="scores__who">
                  <span className="scores__name">
                    {seat.name}
                    {index === play.you.seat ? <span className="scores__mark"> ({team ? 'your team' : 'you'})</span> : null}
                  </span>
                  {won ? (
                    <span className="tag">
                      <Icon name="star" size={16} />
                      Winner
                    </span>
                  ) : null}
                  {team ? (
                    <span className="scores__members">{listNames(seat.members.map((id) => playerName(view, id)))}</span>
                  ) : null}
                </div>
                <span className="scores__score">
                  {seat.score}
                  <span className="visually-hidden"> points</span>
                </span>
              </li>
            );
          })}
        </ol>
        <HouseRulesList view={view} />
      </Box>
      <StandardHighlights view={view} play={play} />
      <Box tab="Round by round" icon="round">
        <StandardPastRounds view={view} play={play} rounds={scoredRounds(play)} />
      </Box>
    </Phase>
  );
}

// ---------------------------------------------------------------------------
// Head to Head
// ---------------------------------------------------------------------------

interface H2HResultsProps {
  view: GameView;
  play: H2HPlayView;
  actions: GameActions;
}

export function H2HResults({ view, play, actions }: H2HResultsProps) {
  const result = play.result;
  const total = play.scores[0] + play.scores[1];

  if (result?.scoring === 'together' || (result === null && play.scoring === 'together')) {
    const bandIndex = result?.scoring === 'together' ? result.bandIndex : -1;
    const verdict = result?.scoring === 'together' ? result.verdict : '';
    return (
      <Phase title="Your verdict" actions={<EndBar view={view} actions={actions} />}>
        <div className="verdict">
          <p className="verdict__name">{verdict}</p>
          <p className="verdict__score">
            Combined score: <strong>{result?.scoring === 'together' ? result.total : total}</strong>
          </p>
        </div>
        <VerdictLadder rules={view.rules} active={bandIndex} />
        <HouseRulesList view={view} />
        <Box tab="Round by round" icon="round">
          <H2HPastRounds view={view} play={play} rounds={h2hScoredRounds(play)} />
        </Box>
      </Phase>
    );
  }

  const winners = result?.scoring === 'versus' ? result.winners : [];
  const youWon = view.you !== null && winners.includes(view.you.id);
  let title: string;
  if (winners.length === 1) title = youWon ? 'You win!' : `${playerName(view, winners[0])} wins!`;
  else if (winners.length > 1) title = `${listNames(winners.map((id) => playerName(view, id)))} share the win`;
  else title = 'That’s the game';

  return (
    <Phase title={title} actions={<EndBar view={view} actions={actions} />}>
      <Box tab="Final scores" icon="list">
        <ol className="scores scores--final">
          {play.players.map((id, index) => {
            const won = winners.includes(id);
            return (
              <li key={id} className={`scores__row${won ? ' scores__row--won' : ''}`}>
                <div className="scores__who">
                  <span className="scores__name">
                    {playerName(view, id)}
                    {view.you?.id === id ? <span className="scores__mark"> (you)</span> : null}
                  </span>
                  {won ? (
                    <span className="tag">
                      <Icon name="star" size={16} />
                      Winner
                    </span>
                  ) : null}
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
      </Box>
      <Box tab="Round by round" icon="round">
        <H2HPastRounds view={view} play={play} rounds={h2hScoredRounds(play)} />
      </Box>
    </Phase>
  );
}

/** "0 to 10", "11 to 15", ... "28 or more": each band starts one above the band before it. */
export function bandRanges(rules: Rules): { range: string; name: string }[] {
  let from = 0;
  return rules.h2h.bands.map((band) => {
    const range = band.max === null ? `${from} or more` : `${from} to ${band.max}`;
    if (band.max !== null) from = band.max + 1;
    return { range, name: band.name };
  });
}

interface VerdictLadderProps {
  rules: Rules;
  /** The band the score landed in. -1 for none. */
  active: number;
}

/** The five verdict bands as a ladder, with a marker on the rung the score landed on. */
export function VerdictLadder({ rules, active }: VerdictLadderProps) {
  const bands = bandRanges(rules);
  return (
    <ol className="ladder" aria-label="The verdicts, from the lowest score to the highest">
      {bands.map((band, index) => (
        <li
          key={band.name}
          className={`ladder__rung${index === active ? ' ladder__rung--active' : ''}`}
          style={{ ['--step' as string]: bands.length > 1 ? index / (bands.length - 1) : 1 }}
          aria-current={index === active ? 'true' : undefined}
        >
          <span className="ladder__range">{band.range}</span>
          <span className="ladder__name">{band.name}</span>
          {index === active ? (
            <span className="ladder__here">
              <Icon name="arrowRight" size={20} strokeWidth={2.6} />
              <span className="visually-hidden">Your verdict: </span>
            </span>
          ) : null}
        </li>
      ))}
    </ol>
  );
}
