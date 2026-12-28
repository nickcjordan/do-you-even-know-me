// More screens for the dev gallery (dev builds only): every state of the TV page, the phone
// screens where the person everyone is waiting on has dropped off, and the "Something broke?"
// form. The views are in fixtures/tv.ts.
//
// A TV screen is drawn in a 16:9 frame. /dev/gallery?only=tv-guess-moved fills the window
// with one, which is the way to check it at 1280 x 720 and 1920 x 1080.

import '../styles/galleryTv.css';

import type { ReactNode } from 'react';
import { galleryNow } from '../fixtures';
import { AWAY_FIXTURES, TV_FIXTURES } from '../fixtures/tv';
import { GameScreen } from '../game/GameScreen';
import type { GameActions, ReportResult } from '../game/helpers';
import { ReportProblem } from '../game/ReportProblem';
import { LargeTextToggle } from '../game/ScoresExtras';
import { TvConnecting, TvScreen } from '../tv/TvScreen';

interface Entry {
  key: string;
  group: string;
  name: string;
  render: () => ReactNode;
}

/**
 * A stand-in for sending a report, so the form's every state can be reached by hand: it takes
 * a moment, then says "sent", or, for a note with the word "fail" in it, that it didn't send.
 */
export async function galleryReport(note: string): Promise<ReportResult> {
  console.info('[gallery] report', note);
  await new Promise((resolve) => window.setTimeout(resolve, 700));
  return /fail/i.test(note) ? { ok: false, message: 'That didn’t send. Please try again in a moment.' } : { ok: true };
}

const quietActions: GameActions = {
  act: (command) => console.info('[gallery] act', command),
  join: (name) => console.info('[gallery] join', name),
  claim: (playerId) => console.info('[gallery] claim', playerId),
  report: galleryReport,
};

/** The bottom of the Scores panel on its own, with the report form open and a note in it. */
function ReportForm({ draft }: { draft: string }) {
  return (
    <div className="page page--game" data-mode="standard">
      <section className="box status" aria-label="This round">
        <div className="status__scores">
          <div className="scores-extras">
            <LargeTextToggle />
            <ReportProblem report={galleryReport} draft={draft} />
          </div>
        </div>
      </section>
    </div>
  );
}

export const EXTRA_ENTRIES: Entry[] = [
  {
    key: 'report-form',
    group: 'Scores panel',
    name: 'Something broke? Form open (Send sends)',
    render: () => <ReportForm draft="The row went blank after I locked in my order, and Next round did nothing." />,
  },
  {
    key: 'report-form-fails',
    group: 'Scores panel',
    name: 'Something broke? A note that fails to send',
    render: () => <ReportForm draft="This one will fail to send, so the words stay in the box." />,
  },
  ...AWAY_FIXTURES.map((fixture) => ({
    key: fixture.key,
    group: 'Away',
    name: fixture.name,
    render: () => <GameScreen view={fixture.view} actions={quietActions} scoresOpen={fixture.scoresOpen} now={galleryNow} />,
  })),
  { key: 'tv-connecting', group: 'TV', name: 'Connecting', render: () => <TvConnecting code="WXYZ" conn="connecting" /> },
  ...TV_FIXTURES.map((fixture) => ({
    key: fixture.key,
    group: 'TV',
    name: fixture.name,
    render: () => <TvScreen view={fixture.view} conn={fixture.conn} now={galleryNow} />,
  })),
];
