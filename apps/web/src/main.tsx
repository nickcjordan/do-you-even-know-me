import '@fontsource/plus-jakarta-sans/500.css';
import '@fontsource/plus-jakarta-sans/500-italic.css';
import '@fontsource/plus-jakarta-sans/700.css';
import './styles/tokens.css';
import './styles/base.css';
import './styles/card.css';
import './styles/components.css';
import './styles/game.css';
import './styles/pages.css';

import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App';
import { takeKeyFromLink } from './net/siteKey';
import { largeText, showTextSize } from './textSize';

// Before anything reads the address: an invite link may be carrying the password.
takeKeyFromLink();

// "Larger text", before the first screen is drawn. index.html has already done this in its
// <head>. Doing it again here costs nothing and covers a page that was served without it.
showTextSize(largeText(), window.location.pathname);

const root = document.getElementById('root');
if (root) {
  createRoot(root).render(
    <StrictMode>
      <App />
    </StrictMode>,
  );
}
