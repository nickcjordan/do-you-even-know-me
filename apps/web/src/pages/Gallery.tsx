// /dev/gallery (dev builds only): every screen from hand-written fixtures, so the whole UI
// can be looked over without a server.
//
//   /dev/gallery                each screen in a phone-sized frame that scrolls like a phone
//   /dev/gallery?tall=1         frames grow to show the whole screen at once
//   /dev/gallery?group=Lobby    one group
//   /dev/gallery?only=KEY       one screen, filling the page (best for checking at 375 px)

import '../styles/gallery.css';

import { CATEGORIES, DEFAULT_RULES, LENS_CARDS, MAIN_DECK } from '@dykm/engine';
import type { ReactNode } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { LensCard, MainCard } from '../components/Card';
import { FlipBadge, Logo, PowerToken, Token } from '../components/Token';
import { FIXTURES, galleryNow } from '../fixtures';
import type { Fixture } from '../fixtures';
import { GameScreen } from '../game/GameScreen';
import type { GameActions } from '../game/helpers';
import { checkRulesText } from '../game/rulesText';
import { EXTRA_ENTRIES, galleryReport } from './galleryExtras';
import { Home } from './Home';
import { PasswordScreen } from './PasswordScreen';
import { Rules } from './Rules';
import { useTitle } from './useTitle';

const quietActions: GameActions = {
  act: (command) => console.info('[gallery] act', command),
  join: (name) => console.info('[gallery] join', name),
  claim: (playerId) => console.info('[gallery] claim', playerId),
  report: galleryReport,
};

interface Entry {
  key: string;
  group: string;
  name: string;
  render: () => ReactNode;
}

function fixtureEntry(fixture: Fixture): Entry {
  return {
    key: fixture.key,
    group: fixture.group,
    name: fixture.name,
    render: () => (
      <GameScreen
        view={fixture.view}
        actions={quietActions}
        conn={fixture.conn}
        notice={fixture.notice ? { id: 1, message: fixture.notice } : null}
        onDismissNotice={() => undefined}
        scoresOpen={fixture.scoresOpen}
        // A clock that stands still, so a timer reads the same on every visit.
        now={galleryNow}
      />
    ),
  };
}

const ENTRIES: Entry[] = [
  { key: 'home', group: 'Pages', name: 'Home', render: () => <Home /> },
  { key: 'rules', group: 'Pages', name: 'Rules', render: () => <Rules /> },
  { key: 'cards', group: 'Pages', name: 'Cards, tokens, and logo', render: () => <Sheet /> },
  {
    key: 'password',
    group: 'Pages',
    name: 'Password',
    render: () => <PasswordScreen code="KNQW" refused={null} onSubmit={() => undefined} />,
  },
  {
    key: 'password-wrong',
    group: 'Pages',
    name: 'Password, wrong one typed',
    render: () => <PasswordScreen code="KNQW" refused="typed" onSubmit={() => undefined} />,
  },
  {
    key: 'password-changed',
    group: 'Pages',
    name: 'Password, remembered one refused',
    render: () => <PasswordScreen code="KNQW" refused="remembered" onSubmit={() => undefined} />,
  },
  ...FIXTURES.map(fixtureEntry),
  ...EXTRA_ENTRIES,
];

const GROUPS = Array.from(new Set(ENTRIES.map((entry) => entry.group)));

export default function Gallery() {
  useTitle('Gallery');
  const [params] = useSearchParams();
  const only = params.get('only');
  const group = params.get('group');
  const tall = params.get('tall') === '1';

  if (only) {
    const entry = ENTRIES.find((e) => e.key === only);
    return entry ? <>{entry.render()}</> : <p className="gallery__bar">No screen called “{only}”.</p>;
  }

  const shown = group ? ENTRIES.filter((entry) => entry.group === group) : ENTRIES;
  const reworded = checkRulesText(DEFAULT_RULES);
  const query = (next: Record<string, string | null>) => {
    const merged = new URLSearchParams(params);
    for (const [key, value] of Object.entries(next)) {
      if (value === null) merged.delete(key);
      else merged.set(key, value);
    }
    const text = merged.toString();
    return text ? `?${text}` : '?';
  };

  return (
    <div className={`gallery${tall ? ' gallery--tall' : ''}`}>
      <header className="gallery__bar">
        <h1 className="heading">Screen gallery</h1>
        <p className="small">
          {ENTRIES.length} screens from fixtures. Nothing here talks to a server: taps are logged to the console, and
          the clock stands still.
        </p>
        <nav className="gallery__nav" aria-label="Groups">
          <Link to={query({ group: null })} aria-current={group ? undefined : 'page'}>
            All
          </Link>
          {GROUPS.map((name) => (
            <Link key={name} to={query({ group: name })} aria-current={group === name ? 'page' : undefined}>
              {name}
            </Link>
          ))}
          <Link to={query({ tall: tall ? null : '1' })}>{tall ? 'Phone-height frames' : 'Full-height frames'}</Link>
        </nav>
        <p className="small" role="status">
          {reworded.length === 0
            ? 'Rules text check: every rules line the screens show is found in rules.md.'
            : `Rules text check FAILED. Not found in rules.md: ${reworded.join(' | ')}`}
        </p>
      </header>

      {GROUPS.filter((name) => !group || name === group).map((name) => (
        <section key={name} className="gallery__group">
          <h2 className="title">{name}</h2>
          <div className="gallery__frames">
            {shown
              .filter((entry) => entry.group === name)
              .map((entry) => (
                <figure key={entry.key} className="frame">
                  <figcaption className="frame__name">
                    <Link to={query({ only: entry.key, group: null, tall: null })}>{entry.name}</Link>
                  </figcaption>
                  <div className="frame__screen">{entry.render()}</div>
                </figure>
              ))}
          </div>
        </section>
      ))}
    </div>
  );
}

/** One of everything, to hold up against the handoff's card samples and token preview. */
function Sheet() {
  const samples = CATEGORIES.map((category) => {
    const withDescription = MAIN_DECK.find((card) => card.category === category.id && card.description);
    return (withDescription ?? MAIN_DECK.find((card) => card.category === category.id))?.index ?? 0;
  });
  const longest = [...MAIN_DECK].sort((a, b) => b.text.length - a.text.length)[0]?.index ?? 0;
  const longestLens = [...LENS_CARDS].sort((a, b) => b.text.length - a.text.length)[0]?.index ?? 0;
  return (
    <div className="page sheet" data-mode="neutral">
      <h1 className="title">Cards, tokens, and logo</h1>

      <h2 className="heading">Main deck, tall</h2>
      <div className="sheet__cards">
        {[...samples, longest].map((id) => (
          <MainCard key={id} id={id} />
        ))}
      </div>

      <h2 className="heading">Main deck, wide (rows)</h2>
      <div className="stack stack--tight">
        {[...samples.slice(0, 3), longest].map((id) => (
          <MainCard key={id} id={id} shape="wide" />
        ))}
      </div>

      <h2 className="heading">Lens cards</h2>
      <div className="sheet__cards">
        <LensCard id={0} />
        <LensCard id={longestLens} />
      </div>

      <h2 className="heading">Tokens</h2>
      <div className="sheet__tokens">
        <Token kind="dd" size={72} labelled />
        <Token kind="mul" size={72} labelled />
        <Token kind="love" size={72} labelled />
        <Token kind="loathe" size={72} labelled />
      </div>
      <div className="sheet__tokens">
        <FlipBadge flip="love" />
        <FlipBadge flip="loathe" />
      </div>
      <div className="sheet__tokens">
        <PowerToken kind="dd" used={false} named />
        <PowerToken kind="dd" used named />
        <PowerToken kind="mul" used={false} named />
        <PowerToken kind="mul" used named />
      </div>

      <h2 className="heading">Logo</h2>
      <div className="sheet__logo">
        <Logo width={160} />
      </div>
      <div className="sheet__logo sheet__logo--dark">
        <Logo width={160} />
      </div>
    </div>
  );
}
