// Asks for the site's shared password. A device sees this once: after that the password is
// remembered, and an invite link brings it along, so most people never see it at all.

import { normalizePassword } from '@dykm/engine';
import { useId, useState } from 'react';
import type { FormEvent } from 'react';
import { ActionBar, SiteBar } from '../components/Chrome';
import { Phase } from '../game/parts';

/** Why the device is being asked again, if it already tried a password. */
export type Refused = 'typed' | 'remembered';

interface PasswordScreenProps {
  code: string;
  refused: Refused | null;
  onSubmit: (key: string) => void;
}

const REFUSED_TEXT: Record<Refused, string> = {
  typed: 'That’s not it. Check the password, and try again.',
  remembered: 'The password this phone remembered didn’t work. It may have changed, so enter it again.',
};

export function PasswordScreen({ code, refused, onSubmit }: PasswordScreenProps) {
  const [value, setValue] = useState('');
  const formId = useId();
  const inputId = useId();
  const noteId = useId();
  const key = normalizePassword(value);

  function submit(event: FormEvent) {
    event.preventDefault();
    if (key) onSubmit(key);
  }

  return (
    <div className="page page--game" data-mode="neutral">
      <SiteBar code={code} />
      <Phase
        title="What’s the password?"
        lead="This game is for friends and family. Ask whoever invited you."
        actions={
          <ActionBar>
            <button type="submit" form={formId} className="btn btn--wide" disabled={!key}>
              Let me in
            </button>
          </ActionBar>
        }
      >
        {refused ? (
          <p id={noteId} className="callout" role="alert">
            {REFUSED_TEXT[refused]}
          </p>
        ) : null}
        <form id={formId} className="field" onSubmit={submit}>
          <label className="field__label" htmlFor={inputId}>
            Password
          </label>
          <input
            id={inputId}
            className="input"
            value={value}
            maxLength={80}
            autoComplete="off"
            autoCapitalize="none"
            autoCorrect="off"
            spellCheck={false}
            enterKeyHint="go"
            aria-describedby={refused ? noteId : undefined}
            onChange={(event) => setValue(event.target.value)}
          />
          <p className="field__hint">Capitals and extra spaces don’t matter. You’ll only be asked once on this phone.</p>
        </form>
      </Phase>
    </div>
  );
}
