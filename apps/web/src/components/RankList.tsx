// A row of cards as a vertical list, lowest at the top and highest at the bottom.
//   RankList: the one you can sort, by dragging a card or with its up and down buttons.
//   PlaceList: the same rows, read-only (someone else's order, a reveal, the scores).

import {
  DndContext,
  KeyboardSensor,
  MouseSensor,
  TouchSensor,
  closestCenter,
  useSensor,
  useSensors,
} from '@dnd-kit/core';
import type { Announcements, DragEndEvent, Modifier, UniqueIdentifier } from '@dnd-kit/core';
import {
  SortableContext,
  arrayMove,
  sortableKeyboardCoordinates,
  useSortable,
  verticalListSortingStrategy,
} from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import type { CardId, Flip } from '@dykm/engine';
import { useState } from 'react';
import type { ReactNode } from 'react';
import { cardInfo } from '../cards';
import { HiddenCard, MainCard } from './Card';
import { Icon } from './Icon';
import { Token } from './Token';

/** What "highest" means this round, in the words of the rules' note. */
export function highestWords(flip: Flip): string {
  return flip === 'love' ? 'love most' : 'loathe most';
}

interface EndsProps {
  /** The round's flip. Leave off for a list that has no order yet. */
  flip?: Flip;
  /** Something small at the right of the "Lowest" line. */
  aside?: ReactNode;
  children: ReactNode;
}

/** The labels at the two ends of a row: "Lowest" on top, "Highest" spelled out below. */
function Ends({ flip, aside, children }: EndsProps) {
  if (!flip) return <div className="rank">{children}</div>;
  return (
    <div className="rank">
      <div className="rank__end">
        <span className="label">Lowest</span>
        <span className="rank__rule" aria-hidden="true" />
        {aside}
      </div>
      {children}
      <div className="rank__end">
        <span className="label">Highest</span>
        <Token kind={flip} size={20} />
        <span className="label">{highestWords(flip)}</span>
        <span className="rank__rule" aria-hidden="true" />
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Sortable
// ---------------------------------------------------------------------------

interface RankListProps {
  /** Lowest first. */
  order: CardId[];
  /** The new order, and the card that was moved to make it. */
  onChange: (order: CardId[], moved: CardId) => void;
  flip: Flip;
  /** A line under a card, e.g. "Yours". */
  meta?: (card: CardId, index: number) => ReactNode;
  /**
   * For a row everyone has already read: the cards go without their descriptions, so the whole
   * row fits a phone screen, and a button brings the descriptions back.
   */
  dense?: boolean;
  /**
   * The row can't be moved any more (the table's time is up). The rows stay just as they were,
   * so nothing jumps, but there is nothing to drag them by and the move buttons are off.
   */
  locked?: boolean;
}

const keyOf = (card: CardId): string => `card-${card}`;
const cardOf = (key: UniqueIdentifier): CardId => Number(String(key).slice(5));
const phraseOf = (key: UniqueIdentifier): string => cardInfo(cardOf(key)).text;

const keepVertical: Modifier = ({ transform }) => ({ ...transform, x: 0 });

export function RankList({ order, onChange, flip, meta, dense = false, locked = false }: RankListProps) {
  const [descriptions, setDescriptions] = useState(false);
  const brief = dense && !descriptions;
  // The button only shows when a card in the row has a description to bring back.
  const toggle =
    dense && order.some((card) => cardInfo(card).description) ? (
      <button type="button" className="rank__toggle" aria-pressed={descriptions} onClick={() => setDescriptions(!descriptions)}>
        {descriptions ? 'Hide descriptions' : 'Show descriptions'}
      </button>
    ) : null;
  const sensors = useSensors(
    useSensor(MouseSensor, { activationConstraint: { distance: 4 } }),
    // Press and hold to pick a card up, so a quick swipe still scrolls the page.
    useSensor(TouchSensor, { activationConstraint: { delay: 160, tolerance: 8 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  );
  const keys = order.map(keyOf);
  const placeOf = (key: UniqueIdentifier): number => keys.indexOf(String(key)) + 1;

  const announcements: Announcements = {
    onDragStart: ({ active }) => `Picked up ${phraseOf(active.id)}, place ${placeOf(active.id)} of ${keys.length}.`,
    onDragOver: ({ active, over }) =>
      over ? `${phraseOf(active.id)} is over place ${placeOf(over.id)} of ${keys.length}.` : undefined,
    onDragEnd: ({ active, over }) =>
      over ? `Dropped ${phraseOf(active.id)} at place ${placeOf(over.id)} of ${keys.length}.` : undefined,
    onDragCancel: ({ active }) => `Put ${phraseOf(active.id)} back.`,
  };

  function move(from: number, to: number) {
    const card = order[from];
    // A card that was in someone's hand when the row locked goes back where it was.
    if (locked || card === undefined || to < 0 || to >= order.length || from === to) return;
    onChange(arrayMove(order, from, to), card);
  }

  function onDragEnd(event: DragEndEvent) {
    const { active, over } = event;
    if (!over || active.id === over.id) return;
    move(keys.indexOf(String(active.id)), keys.indexOf(String(over.id)));
  }

  return (
    <Ends flip={flip} aside={toggle}>
      <DndContext
        sensors={sensors}
        collisionDetection={closestCenter}
        modifiers={[keepVertical]}
        onDragEnd={onDragEnd}
        accessibility={{
          announcements,
          screenReaderInstructions: {
            draggable:
              'To move a card, press space or enter, use the up and down arrow keys, then press space or enter again. Or use the move up and move down buttons.',
          },
        }}
      >
        <SortableContext items={keys} strategy={verticalListSortingStrategy}>
          <ol className="rank__list">
            {order.map((card, index) => (
              <SortableRow
                key={keyOf(card)}
                card={card}
                index={index}
                count={order.length}
                onMove={move}
                brief={brief}
                locked={locked}
                meta={meta ? meta(card, index) : null}
              />
            ))}
          </ol>
        </SortableContext>
      </DndContext>
    </Ends>
  );
}

interface SortableRowProps {
  card: CardId;
  index: number;
  count: number;
  onMove: (from: number, to: number) => void;
  brief: boolean;
  locked: boolean;
  meta: ReactNode;
}

function SortableRow({ card, index, count, onMove, brief, locked, meta }: SortableRowProps) {
  const { attributes, listeners, setNodeRef, setActivatorNodeRef, transform, transition, isDragging } =
    useSortable({ id: keyOf(card), disabled: locked });
  const phrase = cardInfo(card).text;
  // A locked row keeps its place in the list but is no longer a handle: nothing to grab, and
  // nothing for a keyboard to pick up.
  const grab = locked ? {} : { ...attributes, ...listeners };
  return (
    <li
      ref={setNodeRef}
      className={`rank-row rank-row--sortable${isDragging ? ' rank-row--dragging' : ''}`}
      style={{ transform: CSS.Translate.toString(transform), transition }}
    >
      <div
        className={`rank-row__main${locked ? '' : ' rank-row__main--grab'}`}
        ref={setActivatorNodeRef}
        {...grab}
        aria-label={`${phrase}. Place ${index + 1} of ${count}.`}
      >
        <span className="rank-row__place">
          <span className="rank-row__number">{index + 1}</span>
          {locked ? null : <Icon name="grip" size={16} strokeWidth={2.6} />}
        </span>
        <MainCard id={card} shape="wide" brief={brief} />
      </div>
      <div className="rank-row__moves">
        <button
          type="button"
          className="move-btn"
          disabled={locked || index === 0}
          onClick={() => onMove(index, index - 1)}
          aria-label={`Move up: ${phrase}`}
        >
          <Icon name="up" size={22} strokeWidth={2.4} />
        </button>
        <button
          type="button"
          className="move-btn"
          disabled={locked || index === count - 1}
          onClick={() => onMove(index, index + 1)}
          aria-label={`Move down: ${phrase}`}
        >
          <Icon name="down" size={22} strokeWidth={2.4} />
        </button>
      </div>
      {meta ? <div className="rank-row__meta">{meta}</div> : null}
    </li>
  );
}

// ---------------------------------------------------------------------------
// Read-only
// ---------------------------------------------------------------------------

export interface PlaceSlot {
  /** null for a card that isn't shown yet. */
  card: CardId | null;
  /** A line under the card: who played it, whether the table had it right, and so on. */
  meta?: ReactNode;
  /** Draws the row heavier, e.g. the winning card of a tiebreak. */
  strong?: boolean;
}

interface PlaceListProps {
  slots: PlaceSlot[];
  /** Give the flip to number the places and label the ends. Leave off for an unordered row. */
  flip?: Flip;
  label: string;
}

export function PlaceList({ slots, flip, label }: PlaceListProps) {
  const List = flip ? 'ol' : 'ul';
  return (
    <Ends flip={flip}>
      <List className="rank__list" aria-label={label}>
        {slots.map((slot, index) => (
          <li
            key={slot.card === null ? `hidden-${index}` : keyOf(slot.card)}
            className={`rank-row${flip ? '' : ' rank-row--plain'}${slot.strong ? ' rank-row--strong' : ''}`}
          >
            <div className="rank-row__main">
              {flip ? (
                <span className="rank-row__place">
                  <span className="rank-row__number">{index + 1}</span>
                </span>
              ) : null}
              {slot.card === null ? <HiddenCard /> : <MainCard id={slot.card} shape="wide" />}
            </div>
            {slot.meta ? <div className="rank-row__meta">{slot.meta}</div> : null}
          </li>
        ))}
      </List>
    </Ends>
  );
}
