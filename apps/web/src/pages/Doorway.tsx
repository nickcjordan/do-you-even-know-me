// The way in to a game's pages when the site has a password. The game page and the TV page
// both stand behind it, so the password works the same on each.

import { Fragment, useEffect, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { loadSiteKey, PASSWORD_REQUIRED, saveSiteKey, takeKeyFromLink } from '../net/siteKey';
import { PasswordScreen, type Refused } from './PasswordScreen';

/** What the page behind the door needs: the password to connect with, and how to say how that went. */
export interface Door {
  siteKey: string | undefined;
  /** Call when the connection opens. */
  onOpen: () => void;
  /** Call when the server won't take the password. */
  onLocked: () => void;
}

interface DoorwayProps {
  code: string;
  /** The page behind the door. It is made again whenever the password changes. */
  children: (door: Door) => ReactNode;
}

/**
 * When the site has a password, a device needs it before it can connect. One that came by an
 * invite link, or has been here before, already has it and goes straight through.
 */
export function Doorway({ code, children }: DoorwayProps) {
  const [siteKey, setSiteKey] = useState(() => loadSiteKey());
  const [refused, setRefused] = useState<Refused | null>(null);
  const typed = useRef(false);

  // An invite link opened while this game is already on screen only changes the part after
  // the #, so the page doesn't load again. Its password is picked up here.
  useEffect(() => {
    function onHashChange() {
      if (!takeKeyFromLink()) return;
      typed.current = false;
      setRefused(null);
      setSiteKey(loadSiteKey());
    }
    window.addEventListener('hashchange', onHashChange);
    return () => window.removeEventListener('hashchange', onHashChange);
  }, []);

  if (PASSWORD_REQUIRED && (siteKey === undefined || refused)) {
    return (
      <PasswordScreen
        code={code}
        refused={refused}
        onSubmit={(key) => {
          typed.current = true;
          setRefused(null);
          setSiteKey(key);
        }}
      />
    );
  }

  return (
    // A new password is a new connection.
    <Fragment key={siteKey ?? ''}>
      {children({
        siteKey,
        // Kept only once it has worked, so a mistyped password is never remembered.
        onOpen: () => {
          if (siteKey) saveSiteKey(siteKey);
        },
        onLocked: () => setRefused(typed.current ? 'typed' : 'remembered'),
      })}
    </Fragment>
  );
}
