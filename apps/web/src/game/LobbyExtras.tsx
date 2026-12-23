// Two ways to fill seats when there are fewer phones than players, at the bottom of the lobby's
// list of players: put someone else on this phone, or (for the host) add a bot.

import '../styles/shared-phone.css';

import { NAME_MAX } from '@dykm/engine';
import type { GameView } from '@dykm/engine';
import { useId, useState } from 'react';
import type { FormEvent } from 'react';
import { Mark } from '../components/Icon';
import { useHeld } from '../net/heldStore';
import type { GameActions } from './helpers';
import { isHost, playerName } from './helpers';
import { heldHere } from './sharedPhone';


/** Where a person's "Here" or "Away" goes, a bot says what it is. Words, not a color. */
export function BotMark() {
  return (
    <span className="presence bot-mark">
      <svg width={12} height={12} viewBox="0 0 12 12" aria-hidden="true" focusable="false">
        <rect x="1.5" y="2.5" width="9" height="7.5" rx="1.5" fill="none" stroke="currentColor" strokeWidth="1.5" />
        <path d="M4.25 5.75v1M7.75 5.75v1M6 2.5V1" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
      </svg>
      Bot
    </span>
  );
}

interface LobbyExtrasProps {
  view: GameView;
  actions: GameActions;
}

export function LobbyExtras({ view, actions }: LobbyExtrasProps) {
  const held = useHeld(view.code);
  const mine = heldHere(view, held);
  const [adding, setAdding] = useState(false);
  const [name, setName] = useState('');
  const inputId = useId();
  const addHeld = actions.addHeld;
  const showing = playerName(view, view.you?.id);

  function submit(event: FormEvent) {
    event.preventDefault();
    if (name.trim() && addHeld) addHeld(name.trim());
    setName('');
    setAdding(false);
  }

  return (
    <div className="lobby-extras">
      {mine.length > 1 ? (
        <section className="lobby-extras__held">
          <h3 className="field__label">On this phone</h3>
          <ul className="people">
            {mine.map((id) => (
              <li key={id} className="people__row">
                <span className="people__name">{playerName(view, id)}</span>
                {id === view.you?.id ? (
                  <span className="tag">
                    <Mark kind="yes" size={18} />
                    Showing
                  </span>
                ) : (
                  <button type="button" className="btn btn--secondary btn--small" onClick={() => actions.claim(id)}>
                    Switch to {playerName(view, id)}
                  </button>
                )}
              </li>
            ))}
          </ul>
          <p className="field__hint">
            “Change my name” and “Leave” are for {showing}. Switch first to do them for someone else. Once the game
            starts, the phone says who to pass it to.
          </p>
        </section>
      ) : null}

      {adding ? (
        <form className="inline-form" onSubmit={submit}>
          <label className="visually-hidden" htmlFor={inputId}>
            Their name
          </label>
          <input
            id={inputId}
            className="input"
            value={name}
            maxLength={NAME_MAX}
            placeholder="Their name"
            autoCapitalize="words"
            autoFocus
            enterKeyHint="done"
            onChange={(event) => setName(event.target.value)}
          />
          <button type="submit" className="btn">
            {name.trim() ? 'Add' : 'Cancel'}
          </button>
        </form>
      ) : addHeld || isHost(view) ? (
        <div className="lobby-extras__buttons">
          {addHeld ? (
            <button type="button" className="btn btn--secondary btn--small" onClick={() => setAdding(true)}>
              Add someone on this phone
            </button>
          ) : null}
          {isHost(view) ? (
            <button type="button" className="btn btn--secondary btn--small" onClick={() => actions.act({ type: 'addBot' })}>
              Add a bot
            </button>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
