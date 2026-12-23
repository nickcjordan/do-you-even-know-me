// Here or Away, for one player: a filled dot and "Here", or a hollow dot and a heavier "Away".
// The words and the dot's fill carry it; no color does.

import '../styles/presence.css';

import { Dot } from './Icon';

interface PresenceProps {
  /** From `isAway(player)` in game/presence.ts. */
  away: boolean;
  /** Put a name in front, for a line of several people: "Ben" or "Ben (away)". */
  name?: string;
}

export function Presence({ away, name }: PresenceProps) {
  return (
    <span className={`presence${away ? ' presence--away' : ''}`}>
      <Dot filled={!away} />
      {name === undefined ? (away ? 'Away' : 'Here') : `${name}${away ? ' (away)' : ''}`}
    </span>
  );
}
