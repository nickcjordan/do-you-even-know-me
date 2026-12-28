// Pieces the TV page's screens share: the bar across the top, the line across the bottom, a
// stage with a title, the row of cards, and the rows of the scoreboard.

import type { CardId, Flip, GameView, LensId, PlayerId } from '@dykm/engine';
import type { CSSProperties, ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { HiddenCard, MainCard } from '../components/Card';
import { Dot, Icon } from '../components/Icon';
import type { PlaceSlot } from '../components/RankList';
import { highestWords } from '../components/RankList';
import { FlipBadge, Logo, Token } from '../components/Token';
import { hostName } from '../game/helpers';
import { LensLine } from '../game/parts';
import { isAway } from '../game/presence';
import type { ConnState } from '../net/useGameSocket';
import { rowShape, waitingLine, waitingNames } from './tvModel';

// ---------------------------------------------------------------------------
// The bar across the top
// ---------------------------------------------------------------------------

export interface RoundFacts {
  /** "Round 3 of 8" */
  round: string;
  /** Who is who this round. */
  people: ReactNode;
  flip: Flip | null;
  lens: LensId | null;
  /** False when the game has no Lens cards (playing it casual). */
  usesLens: boolean;
}

interface TvTopProps {
  /** The game's code. Leave off when there is no game to name. */
  code?: string;
  conn: ConnState;
  /** The round's facts, while a round is being played. */
  facts?: RoundFacts;
}

export function TvTop({ code, conn, facts }: TvTopProps) {
  return (
    <header className="tv-top">
      <Logo width={64} className="tv-top__logo" />
      {facts ? (
        <div className="tv-facts" aria-label="This round">
          <span className="tv-pill">{facts.round}</span>
          <span className="tv-facts__people">{facts.people}</span>
          {facts.flip ? <FlipBadge flip={facts.flip} /> : <span className="status__pending">Heart token not flipped yet</span>}
          {!facts.usesLens ? null : facts.lens !== null ? (
            <LensLine lens={facts.lens} />
          ) : (
            <span className="status__pending">No Lens yet</span>
          )}
        </div>
      ) : (
        <div className="tv-facts">
          <span className="tv-top__name">Do You Even Know Me?</span>
        </div>
      )}
      {conn === 'reconnecting' ? (
        <span className="tv-conn" role="status">
          <Dot filled={false} />
          Reconnecting…
        </span>
      ) : null}
      {code ? (
        <div className="tv-top__end">
          <span className="tv-top__code">Game {code}</span>
          <Link to={`/game/${code}`} className="tv-top__leave">
            Leave the TV view
          </Link>
        </div>
      ) : null}
    </header>
  );
}

// ---------------------------------------------------------------------------
// The line across the bottom: who the game is waiting on
// ---------------------------------------------------------------------------

export function TvFoot({ view }: { view: GameView }) {
  const line =
    view.status === 'finished'
      ? view.hostId !== null
        ? `${hostName(view)} can start another game with the same players.`
        : null
      : waitingLine(view);
  if (line === null) return null;
  const names = waitingNames(view);
  return (
    <footer className="tv-foot">
      <p className="tv-foot__line">
        <Icon name="clock" />
        <span>{line}</span>
      </p>
      {names.length > 0 ? (
        <ul className="tv-foot__names" aria-label="Who the game is waiting on">
          {names.map((player) => (
            <li key={player.id} className={`tv-chip${player.away ? ' tv-chip--away' : ''}`}>
              <Dot filled={!player.away} />
              <span>{player.name}</span>
              {player.away ? <span className="tv-chip__state">Away</span> : <span className="visually-hidden">Here</span>}
            </li>
          ))}
        </ul>
      ) : null}
    </footer>
  );
}

// ---------------------------------------------------------------------------
// The stage: the big part of the screen
// ---------------------------------------------------------------------------

interface TvStageProps {
  title: ReactNode;
  /** A line under the title. */
  lead?: ReactNode;
  /** Something to sit opposite the title: a count, or the table’s timer. */
  aside?: ReactNode;
  /**
   * Keep the aside beside the title only, so the line under the title has the stage’s whole
   * width. For the table’s guess, where that line names a card and mustn’t lose room to the timer.
   */
  wideLead?: boolean;
  /** Put what's inside in the middle of the stage, for a screen with one big thing on it. */
  centered?: boolean;
  children?: ReactNode;
}

export function TvStage({ title, lead, aside, wideLead = false, centered = false, children }: TvStageProps) {
  return (
    <main className={`tv-stage${centered ? ' tv-stage--centered' : ''}`}>
      <header className={`tv-stage__head${wideLead ? ' tv-stage__head--wide-lead' : ''}`}>
        <div className="tv-stage__words">
          <h1 className="tv-title">{title}</h1>
          {lead ? <div className="tv-lead">{lead}</div> : null}
        </div>
        {aside ? <div className="tv-stage__aside">{aside}</div> : null}
      </header>
      {children}
    </main>
  );
}

/** A count said big, as on the phones: "3" beside "of 5 in the right spot". */
export function TvCount({ number, children }: { number: string; children: ReactNode }) {
  return (
    <div className="tv-count">
      <span className="tv-count__number">{number}</span>
      <span className="tv-count__text">{children}</span>
    </div>
  );
}

// ---------------------------------------------------------------------------
// The row of cards
// ---------------------------------------------------------------------------

export interface TvSlot extends PlaceSlot {
  /**
   * For a place whose card isn't shown yet: a card to draw faintly in it, dashed, such as the
   * one the table guessed there.
   */
  pending?: CardId | null;
}

interface TvRowProps {
  /** Lowest first, when the row has an order. */
  slots: TvSlot[];
  /** Give the flip to number the places and say which end is which. Leave off for an unordered row. */
  flip?: Flip;
  label: string;
}

/**
 * The row of cards, big. A long row runs down two columns, the second carrying on from the
 * bottom of the first, so each card stays large enough to read from the sofa. The cards go
 * without their descriptions for the same reason.
 */
export function TvRow({ slots, flip, label }: TvRowProps) {
  const { columns, rows } = rowShape(slots.length);
  const List = flip ? 'ol' : 'ul';
  return (
    <div className="tv-row" data-columns={columns} style={{ '--tv-rows': rows } as CSSProperties}>
      {flip ? (
        <p className="tv-row__ends">
          <span className="tv-row__number">1</span>
          <span className="label">Lowest</span>
          <span className="tv-row__rule" aria-hidden="true" />
          <span className="label">Highest</span>
          <Token kind={flip} size={20} />
          <span className="label">{highestWords(flip)}</span>
          <span className="tv-row__number">{slots.length}</span>
        </p>
      ) : null}
      <List className="tv-row__list" aria-label={label}>
        {slots.map((slot, index) => {
          const pending = slot.card === null && slot.pending !== null && slot.pending !== undefined ? slot.pending : null;
          const classes = ['tv-row__item', slot.strong ? 'tv-row__item--strong' : '', pending !== null ? 'tv-row__item--pending' : '']
            .filter(Boolean)
            .join(' ');
          return (
            <li key={slot.card === null ? `hidden-${index}` : `card-${slot.card}`} className={classes}>
              {flip ? <span className="tv-row__number tv-row__place">{index + 1}</span> : null}
              <div className="tv-row__card">
                {slot.card !== null ? (
                  <MainCard id={slot.card} shape="wide" brief />
                ) : pending !== null ? (
                  <MainCard id={pending} shape="wide" brief />
                ) : (
                  <HiddenCard />
                )}
              </div>
              {slot.meta ? <div className="tv-row__meta">{slot.meta}</div> : null}
            </li>
          );
        })}
      </List>
    </div>
  );
}

// ---------------------------------------------------------------------------
// The scoreboard down the side
// ---------------------------------------------------------------------------

interface TvSideProps {
  title: string;
  children: ReactNode;
}

export function TvSide({ title, children }: TvSideProps) {
  return (
    <aside className="tv-side" aria-label={title}>
      <h2 className="tv-side__head label">{title}</h2>
      {children}
    </aside>
  );
}

interface TvScoreRowProps {
  name: string;
  /** Leave off for a row that has no number, such as someone in the lobby. */
  score?: number;
  /** A line under the name: a team's members, how the points were made. */
  under?: ReactNode;
  /** The game is waiting on this one. */
  up?: boolean;
  /** Tags beside the name: Judge, Double Down, Away, Winner. */
  tags?: ReactNode;
  /** What this row gained in the round just scored. */
  gain?: number | null;
  won?: boolean;
}

export function TvScoreRow({ name, score, under, up = false, tags, gain = null, won = false }: TvScoreRowProps) {
  return (
    <li className={`tv-scores__row${won ? ' tv-scores__row--won' : ''}${up ? ' tv-scores__row--up' : ''}`}>
      <div className="tv-scores__who">
        <span className="tv-scores__name">
          {up ? (
            <span className="tv-scores__up">
              <Icon name="clock" />
              <span className="visually-hidden">The game is waiting on </span>
            </span>
          ) : null}
          {name}
        </span>
        {tags ? <span className="tv-scores__tags">{tags}</span> : null}
        {under ? <span className="tv-scores__under">{under}</span> : null}
      </div>
      {gain !== null ? <span className="tv-scores__gain">+{gain}</span> : null}
      {score !== undefined ? (
        <span className="tv-scores__score">
          {score}
          <span className="visually-hidden"> points</span>
        </span>
      ) : null}
    </li>
  );
}

/** A small tag with an icon, for the scoreboard and the lists of people. */
export function TvTag({ icon, children }: { icon: string; children: ReactNode }) {
  return (
    <span className="tag">
      <Icon name={icon} />
      {children}
    </span>
  );
}

/** "Away" for one player, and nothing when they are here: on a TV only the exception is worth the room. */
export function TvAway({ view, id }: { view: GameView; id: PlayerId }) {
  const player = view.players.find((p) => p.id === id);
  if (!player || !isAway(player)) return null;
  return (
    <span className="presence presence--away">
      <Dot filled={false} />
      Away
    </span>
  );
}
