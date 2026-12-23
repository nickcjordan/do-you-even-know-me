// More screens for the dev gallery (dev builds only): every state of the TV page, and the
// phone screens where the person everyone is waiting on has dropped off. Their views are in
// fixtures/tv.ts.
//
// A TV screen is drawn in a 16:9 frame. /dev/gallery?only=tv-guess-moved fills the window
// with one, which is the way to check it at 1280 x 720 and 1920 x 1080.

import '../styles/galleryTv.css';

import type { ReactNode } from 'react';
import { AWAY_FIXTURES, TV_FIXTURES } from '../fixtures/tv';
import { GameScreen } from '../game/GameScreen';
import type { GameActions } from '../game/helpers';
import { TvConnecting, TvScreen } from '../tv/TvScreen';

interface Entry {
  key: string;
  group: string;
  name: string;
  render: () => ReactNode;
}

const quietActions: GameActions = {
  act: (command) => console.info('[gallery] act', command),
  join: (name) => console.info('[gallery] join', name),
  claim: (playerId) => console.info('[gallery] claim', playerId),
};

export const EXTRA_ENTRIES: Entry[] = [
  ...AWAY_FIXTURES.map((fixture) => ({
    key: fixture.key,
    group: 'Away',
    name: fixture.name,
    render: () => <GameScreen view={fixture.view} actions={quietActions} scoresOpen={fixture.scoresOpen} />,
  })),
  { key: 'tv-connecting', group: 'TV', name: 'Connecting', render: () => <TvConnecting code="WXYZ" conn="connecting" /> },
  ...TV_FIXTURES.map((fixture) => ({
    key: fixture.key,
    group: 'TV',
    name: fixture.name,
    render: () => <TvScreen view={fixture.view} conn={fixture.conn} />,
  })),
];
