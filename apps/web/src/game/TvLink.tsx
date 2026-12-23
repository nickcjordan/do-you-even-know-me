// "Show on a TV": the way to a game's big-screen page (/game/CODE/tv).

import '../styles/tvLink.css';

import { inviteLink } from '../net/siteKey';
import { tvLinkFrom } from '../tv/tvModel';

/** A little TV, in the same line style as the other icons. */
function TvIcon() {
  return (
    <svg
      className="tv-link__icon"
      width={24}
      height={24}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={2}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
    >
      <path d="M3 5h18v12H3zM8 21h8M12 17v4" />
    </svg>
  );
}

/**
 * Opens the TV page in a new tab, so the game on this device stays where it is.
 *
 * It is a plain link with the whole address, made the way an invite link is: it carries the
 * site's password after the #, so it also works copied to the laptop that is plugged into the
 * TV. The TV page only watches, whichever device opens it.
 */
export function TvLink({ code }: { code: string }) {
  return (
    <a className="tv-link" href={tvLinkFrom(inviteLink(code))} target="_blank" rel="noopener">
      <TvIcon />
      <span className="tv-link__text">
        <span className="tv-link__name">Show on a TV</span>
        <span className="small">A big-screen view of the game for the room. Opens in a new tab.</span>
      </span>
    </a>
  );
}
