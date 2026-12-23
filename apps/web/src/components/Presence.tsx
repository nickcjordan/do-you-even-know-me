// Here or Away, for one player: a filled dot and "Here", or a hollow dot and a heavier "Away".
// A bot has no phone to be here or away on, so it says "Bot" instead. The words and the icon
// carry it; no color does.

import '../styles/presence.css';

import { Dot } from './Icon';

interface PresenceProps {
  /** From `isAway(player)` in game/presence.ts. */
  away: boolean;
  /** Put a name in front, for a line of several people: "Ben" or "Ben (away)". */
  name?: string;
  /** True for one of the game's own bots. */
  bot?: boolean;
}

/** Where a person's "Here" or "Away" goes, a bot says what it is. */
export function BotMark({ name }: { name?: string }) {
  return (
    <span className="presence bot-mark">
      <svg width={12} height={12} viewBox="0 0 12 12" aria-hidden="true" focusable="false">
        <rect x="1.5" y="2.5" width="9" height="7.5" rx="1.5" fill="none" stroke="currentColor" strokeWidth="1.5" />
        <path d="M4.25 5.75v1M7.75 5.75v1M6 2.5V1" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
      </svg>
      {name === undefined ? 'Bot' : `${name} (bot)`}
    </span>
  );
}

export function Presence({ away, name, bot = false }: PresenceProps) {
  if (bot) return <BotMark name={name} />;
  return (
    <span className={`presence${away ? ' presence--away' : ''}`}>
      <Dot filled={!away} />
      {name === undefined ? (away ? 'Away' : 'Here') : `${name}${away ? ' (away)' : ''}`}
    </span>
  );
}
