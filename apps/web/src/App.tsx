import { Suspense, lazy, useLayoutEffect } from 'react';
import { BrowserRouter, Link, Route, Routes, useLocation } from 'react-router-dom';
import { SiteBar } from './components/Chrome';
import { TokenSprite } from './components/Token';
import { GamePage } from './pages/GamePage';
import { Home } from './pages/Home';
import { Rules } from './pages/Rules';
import { TvPage } from './pages/TvPage';
import { largeText, showTextSize } from './textSize';

// The gallery and its fixtures are only in dev builds: this branch is dropped from production.
const Gallery = import.meta.env.DEV ? lazy(() => import('./pages/Gallery')) : null;

/**
 * Keeps "Larger text" right as the address changes without a page load: the TV page never
 * takes it, and every other page does. Before the new page is drawn, so nothing jumps.
 */
function TextSize() {
  const { pathname } = useLocation();
  useLayoutEffect(() => {
    showTextSize(largeText(), pathname);
  }, [pathname]);
  return null;
}

export function App() {
  return (
    <BrowserRouter>
      <TextSize />
      <TokenSprite />
      <Routes>
        <Route path="/" element={<Home />} />
        <Route path="/rules" element={<Rules />} />
        <Route path="/game/:code" element={<GamePage />} />
        <Route path="/game/:code/tv" element={<TvPage />} />
        {Gallery ? (
          <Route
            path="/dev/gallery"
            element={
              <Suspense fallback={null}>
                <Gallery />
              </Suspense>
            }
          />
        ) : null}
        <Route path="*" element={<NotFound />} />
      </Routes>
    </BrowserRouter>
  );
}

function NotFound() {
  return (
    <div className="page page--game" data-mode="neutral">
      <SiteBar />
      <main className="phase">
        <div className="phase__head">
          <h1 className="title">Nothing here</h1>
          <p className="lead">That page doesn’t exist. If you were sent a game link, check it has all 4 characters.</p>
        </div>
        <Link to="/" className="btn btn--wide">
          Back to the start
        </Link>
      </main>
    </div>
  );
}
