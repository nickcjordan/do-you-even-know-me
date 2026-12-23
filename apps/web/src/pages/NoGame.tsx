// What /game/CODE shows when nobody has started a game with that code. A link never makes a
// game, so a mistyped code lands here instead of in an empty lobby that looks like the real one.

import { Link, useNavigate } from 'react-router-dom';
import { SiteBar } from '../components/Chrome';
import { Phase } from '../game/parts';
import { newGame } from '../net/newGame';

interface NoGameProps {
  code: string;
  /** This device asked for a new game and every code it tried had one already. */
  stuck?: boolean;
}

export function NoGame({ code, stuck = false }: NoGameProps) {
  const navigate = useNavigate();
  // Always a new code of its own, never the one in this link.
  const startNew = () => navigate(`/game/${newGame.start()}`);

  if (stuck) {
    return (
      <div className="page page--game" data-mode="neutral">
        <SiteBar />
        <Phase title="That didn’t start a game" lead="Something went wrong making a new game. Try it once more.">
          <button type="button" className="btn btn--wide" onClick={startNew}>
            Start a new game
          </button>
          <Link to="/" className="btn btn--wide btn--secondary">
            Back to the start
          </Link>
        </Phase>
      </div>
    );
  }

  return (
    <div className="page page--game" data-mode="neutral">
      <SiteBar />
      <Phase
        title="There’s no game with this code"
        lead={
          <>
            Nobody has started a game with the code <strong>{code}</strong>. Check the code with whoever invited
            you.
          </>
        }
        note="Games are kept for 30 days after their last move. A link to an older game ends up here too."
      >
        <Link to="/" className="btn btn--wide">
          Enter a different code
        </Link>
        <div className="stack stack--tight">
          <button type="button" className="btn btn--wide btn--secondary" onClick={startNew}>
            Start a new game
          </button>
          <p className="small center">A new game gets a new code of its own.</p>
        </div>
      </Phase>
    </div>
  );
}
