// The home page, laid out like the rulebook's cover: the logo, the title, the tagline, and
// the three mode strips. Then the two ways in: start a game, or enter a code.

import { useId, useState } from 'react';
import type { FormEvent } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { MODE_STRIPS, ModeStrip } from '../components/Box';
import { Logo } from '../components/Token';
import { newGame } from '../net/newGame';
import { cleanCode, isCode } from '../net/playerStore';
import { useTitle } from './useTitle';

export function Home() {
  useTitle();
  const navigate = useNavigate();
  const [code, setCode] = useState('');
  const inputId = useId();
  const hintId = useId();
  const ready = isCode(code);

  function join(event: FormEvent) {
    event.preventDefault();
    if (ready) navigate(`/game/${code}`);
  }

  return (
    <div className="page home">
      <header className="home__cover">
        <Logo width={132} className="home__logo" />
        <h1 className="home__title">Do You Even Know Me?</h1>
        <p className="home__tagline">A card game about guessing what the people you know best love and loathe.</p>
      </header>

      <div className="stack stack--tight">
        {MODE_STRIPS.map((strip) => (
          <ModeStrip key={strip.mode} {...strip} />
        ))}
      </div>

      <section className="home__start stack">
        <button type="button" className="btn btn--wide" onClick={() => navigate(`/game/${newGame.start()}`)}>
          New game
        </button>

        <p className="home__or label" aria-hidden="true">
          or
        </p>

        <form className="field" onSubmit={join}>
          <label className="field__label" htmlFor={inputId}>
            Enter game code
          </label>
          <div className="home__join">
            <input
              id={inputId}
              className="input input--code"
              value={code}
              inputMode="text"
              autoCapitalize="characters"
              autoComplete="off"
              autoCorrect="off"
              spellCheck={false}
              maxLength={4}
              placeholder="ABCD"
              aria-describedby={hintId}
              onChange={(event) => setCode(cleanCode(event.target.value))}
            />
            <button type="submit" className="btn btn--secondary" disabled={!ready}>
              Join game
            </button>
          </div>
          <p id={hintId} className="field__hint">
            The 4 letters and numbers from whoever started the game.
          </p>
        </form>
      </section>

      <p className="center">
        <Link to="/rules" className="btn btn--quiet">
          How to play
        </Link>
      </p>
    </div>
  );
}
